//! Модуль клиента Source / Minecraft RCON протокола.
//!
//! Реализует спецификацию Source RCON Protocol с учетом особенностей Minecraft серверов:
//! - Потоковая обработка TCP и правильная буферизация.
//! - Поддержка склеенных и фрагментированных пакетов (multi-packet responses).
//! - Таймауты на сетевые операции (по умолчанию 3 секунды).
//! - Защита от зависаний и переполнения памяти.

use std::fmt;
use std::str::Utf8Error;
use std::sync::atomic::{AtomicI32, Ordering};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpStream, ToSocketAddrs};
use tokio::time::timeout;

/// Тип пакета: Ответ сервера со значением/выводом команды.
pub const SERVERDATA_RESPONSE_VALUE: i32 = 0;
/// Тип пакета: Выполнение команды на сервере.
pub const SERVERDATA_EXECCOMMAND: i32 = 2;
/// Тип пакета: Ответ сервера на попытку аутентификации.
pub const SERVERDATA_AUTH_RESPONSE: i32 = 2;
/// Тип пакета: Запрос аутентификации с паролем.
pub const SERVERDATA_AUTH: i32 = 3;

/// Значение Request ID, возвращаемое сервером при ошибке аутентификации.
pub const AUTH_FAILURE_ID: i32 = -1;

/// Минимальная длина пакета по спецификации: 4 (ID) + 4 (Type) + 1 (Null Body) + 1 (Null Pad) = 10 байт.
pub const MIN_PACKET_LENGTH: usize = 10;
/// Максимальный допустимый размер пакета для предотвращения DoS / переполнения памяти.
pub const MAX_PACKET_LENGTH: usize = 65536;
/// Стандартный таймаут для сетевых операций.
pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(3);
/// Таймаут ожидания последующих фрагментов многопакетного ответа.
pub const MULTI_PACKET_WINDOW: Duration = Duration::from_millis(60);

/// Ошибки RCON протокола и клиента.
#[derive(Debug)]
pub enum RconError {
    /// Ошибка ввода-вывода (TCP сокет).
    Io(std::io::Error),
    /// Превышен таймаут выполнения операции.
    Timeout,
    /// Ошибка аутентификации (неверный пароль).
    AuthFailed,
    /// Соединение закрыто сервером.
    ConnectionClosed,
    /// Некорректная длина пакета.
    InvalidLength(i32),
    /// Пакет превышает максимально допустимый размер.
    PacketTooLarge(usize),
    /// Некорректная структура пакета (отсутствуют нуль-терминаторы).
    InvalidPacketStructure(String),
    /// Некорректная UTF-8 кодировка в теле ответа.
    InvalidUtf8(Utf8Error),
    /// Несоответствие идентификатора запроса и ответа.
    RequestIdMismatch { expected: i32, received: i32 },
}

impl fmt::Display for RconError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(err) => write!(f, "Сетевая ошибка I/O: {err}"),
            Self::Timeout => write!(f, "Превышен таймаут выполнения RCON операции"),
            Self::AuthFailed => write!(f, "Аутентификация RCON не удалась: неверный пароль"),
            Self::ConnectionClosed => write!(f, "Соединение было закрыто удаленным RCON сервером"),
            Self::InvalidLength(len) => write!(f, "Некорректная длина RCON пакета: {len}"),
            Self::PacketTooLarge(len) => write!(f, "Пакет слишком велик ({len} байт)"),
            Self::InvalidPacketStructure(msg) => write!(f, "Нарушена структура RCON пакета: {msg}"),
            Self::InvalidUtf8(err) => write!(f, "Ошибка декодирования UTF-8: {err}"),
            Self::RequestIdMismatch { expected, received } => {
                write!(f, "Несовпадение Request ID (ожидался: {expected}, получен: {received})")
            }
        }
    }
}

impl std::error::Error for RconError {}

impl From<std::io::Error> for RconError {
    fn from(err: std::io::Error) -> Self {
        Self::Io(err)
    }
}

impl From<Utf8Error> for RconError {
    fn from(err: Utf8Error) -> Self {
        Self::InvalidUtf8(err)
    }
}

/// RCON пакет по спецификации Source RCON Protocol.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RconPacket {
    /// Уникальный идентификатор запроса (Little-Endian i32).
    pub id: i32,
    /// Тип пакета (Little-Endian i32).
    pub packet_type: i32,
    /// Полезная нагрузка (тело пакета без завершающих нулей).
    pub body: Vec<u8>,
}

impl RconPacket {
    /// Создает новый пакет с произвольными параметрами.
    pub fn new(id: i32, packet_type: i32, body: impl Into<Vec<u8>>) -> Self {
        Self {
            id,
            packet_type,
            body: body.into(),
        }
    }

    /// Создает пакет аутентификации (`SERVERDATA_AUTH`).
    pub fn auth(id: i32, password: &str) -> Self {
        Self::new(id, SERVERDATA_AUTH, password.as_bytes().to_vec())
    }

    /// Создает пакет выполнения команды (`SERVERDATA_EXECCOMMAND`).
    pub fn exec(id: i32, command: &str) -> Self {
        Self::new(id, SERVERDATA_EXECCOMMAND, command.as_bytes().to_vec())
    }

    /// Сериализует пакет в бинарный формат:
    /// `[Length: i32 LE][ID: i32 LE][Type: i32 LE][Body bytes][0x00][0x00]`
    pub fn serialize(&self) -> Vec<u8> {
        let payload_len = self.body.len();
        // Длина = sizeof(ID) + sizeof(Type) + body.len() + 1 (null terminator) + 1 (empty null pad)
        let packet_length = 4 + 4 + payload_len + 2;
        let mut buffer = Vec::with_capacity(4 + packet_length);

        buffer.extend_from_slice(&(packet_length as i32).to_le_bytes());
        buffer.extend_from_slice(&self.id.to_le_bytes());
        buffer.extend_from_slice(&self.packet_type.to_le_bytes());
        buffer.extend_from_slice(&self.body);
        buffer.push(0x00);
        buffer.push(0x00);

        buffer
    }

    /// Пытается десериализовать пакет из буфера.
    pub fn try_deserialize(data: &[u8]) -> Result<Option<(Self, usize)>, RconError> {
        if data.len() < 4 {
            return Ok(None);
        }

        let length = i32::from_le_bytes([data[0], data[1], data[2], data[3]]);
        if length < MIN_PACKET_LENGTH as i32 {
            return Err(RconError::InvalidLength(length));
        }

        let total_packet_bytes = 4 + length as usize;
        if total_packet_bytes > MAX_PACKET_LENGTH {
            return Err(RconError::PacketTooLarge(total_packet_bytes));
        }

        if data.len() < total_packet_bytes {
            return Ok(None);
        }

        let id = i32::from_le_bytes([data[4], data[5], data[6], data[7]]);
        let packet_type = i32::from_le_bytes([data[8], data[9], data[10], data[11]]);

        let body_and_pads = &data[12..total_packet_bytes];
        if body_and_pads.len() < 2 {
            return Err(RconError::InvalidPacketStructure(
                "Пакет короче минимального размера терминаторов".into(),
            ));
        }

        let pad1 = body_and_pads[body_and_pads.len() - 2];
        let pad2 = body_and_pads[body_and_pads.len() - 1];
        if pad1 != 0x00 || pad2 != 0x00 {
            return Err(RconError::InvalidPacketStructure(format!(
                "Ожидались завершающие нули (0x00, 0x00), получено: ({pad1:#x}, {pad2:#x})"
            )));
        }

        let body = body_and_pads[..body_and_pads.len() - 2].to_vec();

        Ok(Some((
            Self {
                id,
                packet_type,
                body,
            },
            total_packet_bytes,
        )))
    }

    /// Возвращает тело пакета в виде UTF-8 строки.
    pub fn body_as_str(&self) -> Result<&str, Utf8Error> {
        std::str::from_utf8(&self.body)
    }
}

/// Асинхронный клиент RCON для Minecraft.
pub struct RconClient {
    stream: TcpStream,
    read_buffer: Vec<u8>,
    counter: AtomicI32,
    timeout_duration: Duration,
}

impl RconClient {
    pub async fn connect<A: ToSocketAddrs>(addr: A, password: &str) -> Result<Self, RconError> {
        Self::connect_with_timeout(addr, password, DEFAULT_TIMEOUT).await
    }

    pub async fn connect_with_timeout<A: ToSocketAddrs>(
        addr: A,
        password: &str,
        operation_timeout: Duration,
    ) -> Result<Self, RconError> {
        let stream = match timeout(operation_timeout, TcpStream::connect(addr)).await {
            Ok(res) => res?,
            Err(_) => return Err(RconError::Timeout),
        };

        let _ = stream.set_nodelay(true);

        let mut client = Self {
            stream,
            read_buffer: Vec::with_capacity(4096),
            counter: AtomicI32::new(1),
            timeout_duration: operation_timeout,
        };

        client.authenticate(password).await?;
        Ok(client)
    }

    fn next_request_id(&self) -> i32 {
        let id = self.counter.fetch_add(1, Ordering::SeqCst);
        if id <= 0 {
            self.counter.store(2, Ordering::SeqCst);
            1
        } else {
            id
        }
    }

    async fn authenticate(&mut self, password: &str) -> Result<(), RconError> {
        let req_id = self.next_request_id();
        let auth_pkt = RconPacket::auth(req_id, password);

        self.send_packet(&auth_pkt).await?;

        loop {
            let resp = self.read_single_packet().await?;

            if resp.packet_type == SERVERDATA_AUTH_RESPONSE {
                if resp.id == AUTH_FAILURE_ID {
                    return Err(RconError::AuthFailed);
                }
                if resp.id != req_id {
                    return Err(RconError::RequestIdMismatch {
                        expected: req_id,
                        received: resp.id,
                    });
                }
                return Ok(());
            }

            if resp.packet_type == SERVERDATA_RESPONSE_VALUE {
                continue;
            }

            if resp.id == AUTH_FAILURE_ID {
                return Err(RconError::AuthFailed);
            }
        }
    }

    pub async fn send_packet(&mut self, packet: &RconPacket) -> Result<(), RconError> {
        let data = packet.serialize();
        match timeout(self.timeout_duration, self.stream.write_all(&data)).await {
            Ok(res) => res?,
            Err(_) => return Err(RconError::Timeout),
        };
        match timeout(self.timeout_duration, self.stream.flush()).await {
            Ok(res) => res?,
            Err(_) => return Err(RconError::Timeout),
        };
        Ok(())
    }

    async fn read_single_packet(&mut self) -> Result<RconPacket, RconError> {
        let deadline = tokio::time::Instant::now() + self.timeout_duration;

        loop {
            if let Some((packet, bytes_consumed)) = RconPacket::try_deserialize(&self.read_buffer)? {
                self.read_buffer.drain(0..bytes_consumed);
                return Ok(packet);
            }

            let now = tokio::time::Instant::now();
            if now >= deadline {
                return Err(RconError::Timeout);
            }

            let mut chunk = [0u8; 4096];
            let read_future = self.stream.read(&mut chunk);
            let bytes_read = match timeout(deadline - now, read_future).await {
                Ok(res) => res?,
                Err(_) => return Err(RconError::Timeout),
            };

            if bytes_read == 0 {
                return Err(RconError::ConnectionClosed);
            }

            self.read_buffer.extend_from_slice(&chunk[..bytes_read]);
        }
    }

    pub async fn execute(&mut self, command: &str) -> Result<String, RconError> {
        let req_id = self.next_request_id();
        let cmd_pkt = RconPacket::exec(req_id, command);

        self.send_packet(&cmd_pkt).await?;

        let first_packet = self.read_single_packet().await?;
        if first_packet.id != req_id {
            return Err(RconError::RequestIdMismatch {
                expected: req_id,
                received: first_packet.id,
            });
        }

        let mut output_bytes = first_packet.body;

        loop {
            if let Some((next_pkt, bytes_consumed)) = RconPacket::try_deserialize(&self.read_buffer)? {
                if next_pkt.id == req_id && next_pkt.packet_type == SERVERDATA_RESPONSE_VALUE {
                    self.read_buffer.drain(0..bytes_consumed);
                    output_bytes.extend_from_slice(&next_pkt.body);
                    continue;
                }
            }

            let mut chunk = [0u8; 4096];
            let read_result = timeout(MULTI_PACKET_WINDOW, self.stream.read(&mut chunk)).await;

            match read_result {
                Ok(Ok(0)) => break,
                Ok(Ok(n)) => {
                    self.read_buffer.extend_from_slice(&chunk[..n]);
                    while let Some((next_pkt, bytes_consumed)) = RconPacket::try_deserialize(&self.read_buffer)? {
                        if next_pkt.id == req_id && next_pkt.packet_type == SERVERDATA_RESPONSE_VALUE {
                            self.read_buffer.drain(0..bytes_consumed);
                            output_bytes.extend_from_slice(&next_pkt.body);
                        } else {
                            break;
                        }
                    }
                }
                Ok(Err(e)) => return Err(RconError::Io(e)),
                Err(_) => {
                    break;
                }
            }
        }

        let response_str = String::from_utf8(output_bytes).map_err(|e| e.utf8_error())?;
        Ok(response_str)
    }

    pub async fn close(mut self) -> Result<(), RconError> {
        let _ = self.stream.shutdown().await;
        Ok(())
    }

    /// Конструктор для быстрого выполнения одиночных команд (N-API / CLI).
    pub fn new(host: impl Into<String>, port: u16, password: impl Into<String>) -> RconCommandRunner {
        RconCommandRunner {
            host: host.into(),
            port,
            password: password.into(),
            timeout: DEFAULT_TIMEOUT,
        }
    }

    /// Алиас execute для соответствия спецификации send_command
    #[inline]
    pub async fn send_command(&mut self, command: &str) -> Result<String, RconError> {
        self.execute(command).await
    }

    /// Алиас execute для обратной совместимости
    #[inline]
    pub async fn execute_command(&mut self, command: &str) -> Result<String, RconError> {
        self.execute(command).await
    }
}

/// Одноразовый раннер RCON команд для N-API и CLI.
#[derive(Debug, Clone)]
pub struct RconCommandRunner {
    host: String,
    port: u16,
    password: String,
    timeout: Duration,
}

impl RconCommandRunner {
    pub async fn execute_command(&self, command: &str) -> Result<String, RconError> {
        let addr = format!("{}:{}", self.host, self.port);
        let mut client = RconClient::connect_with_timeout(&addr, &self.password, self.timeout).await?;
        let response = client.execute(command).await?;
        let _ = client.close().await;
        Ok(response)
    }

    #[inline]
    pub async fn send_command(&self, command: &str) -> Result<String, RconError> {
        self.execute_command(command).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_packet_serialization() {
        let packet = RconPacket::new(1234, SERVERDATA_EXECCOMMAND, b"help".to_vec());
        let serialized = packet.serialize();

        assert_eq!(serialized.len(), 18);
        assert_eq!(&serialized[0..4], &14i32.to_le_bytes());
        assert_eq!(&serialized[4..8], &1234i32.to_le_bytes());
        assert_eq!(&serialized[8..12], &SERVERDATA_EXECCOMMAND.to_le_bytes());
        assert_eq!(&serialized[12..16], b"help");
        assert_eq!(serialized[16], 0x00);
        assert_eq!(serialized[17], 0x00);
    }

    #[test]
    fn test_packet_deserialization_roundtrip() {
        let original = RconPacket::auth(42, "supersecret");
        let serialized = original.serialize();

        let res = RconPacket::try_deserialize(&serialized).expect("Десериализация должна пройти успешно");
        assert!(res.is_some());

        let (parsed, bytes_read) = res.unwrap();
        assert_eq!(bytes_read, serialized.len());
        assert_eq!(parsed.id, 42);
        assert_eq!(parsed.packet_type, SERVERDATA_AUTH);
        assert_eq!(parsed.body_as_str().unwrap(), "supersecret");
    }

    #[test]
    fn test_partial_packet_buffering() {
        let packet = RconPacket::exec(10, "list");
        let serialized = packet.serialize();

        let partial = &serialized[..6];
        let res = RconPacket::try_deserialize(partial).expect("Не должно быть ошибки длины");
        assert!(res.is_none(), "Неполный пакет должен возвращать None");

        let res = RconPacket::try_deserialize(&serialized).expect("Должен распознать полный пакет");
        assert!(res.is_some());
    }

    #[test]
    fn test_multiple_packets_in_buffer() {
        let pkt1 = RconPacket::new(1, SERVERDATA_RESPONSE_VALUE, b"Part1".to_vec());
        let pkt2 = RconPacket::new(1, SERVERDATA_RESPONSE_VALUE, b"Part2".to_vec());

        let mut buffer = pkt1.serialize();
        buffer.extend_from_slice(&pkt2.serialize());

        let (first, len1) = RconPacket::try_deserialize(&buffer).unwrap().unwrap();
        assert_eq!(first.body_as_str().unwrap(), "Part1");

        let remaining = &buffer[len1..];
        let (second, len2) = RconPacket::try_deserialize(remaining).unwrap().unwrap();
        assert_eq!(second.body_as_str().unwrap(), "Part2");
        assert_eq!(len1 + len2, buffer.len());
    }

    #[test]
    fn test_auth_failure_id() {
        let failure_packet = RconPacket::new(AUTH_FAILURE_ID, SERVERDATA_AUTH_RESPONSE, Vec::new());
        assert_eq!(failure_packet.id, -1);
        assert_eq!(failure_packet.packet_type, SERVERDATA_AUTH_RESPONSE);
    }

    #[test]
    fn test_invalid_packet_length() {
        let mut invalid_data = vec![0u8; 12];
        invalid_data[0..4].copy_from_slice(&5i32.to_le_bytes());

        let res = RconPacket::try_deserialize(&invalid_data);
        assert!(matches!(res, Err(RconError::InvalidLength(5))));
    }

    #[test]
    fn test_invalid_packet_structure_missing_nulls() {
        let mut packet_data = RconPacket::exec(1, "test").serialize();
        let last_idx = packet_data.len() - 1;
        packet_data[last_idx] = 0xFF;

        let res = RconPacket::try_deserialize(&packet_data);
        assert!(matches!(res, Err(RconError::InvalidPacketStructure(_))));
    }

    #[test]
    fn test_utf8_payload() {
        let unicode_text = "Игроков онлайн: 3/20 [Алиса, Боб, Карл]";
        let packet = RconPacket::new(99, SERVERDATA_RESPONSE_VALUE, unicode_text.as_bytes().to_vec());
        let serialized = packet.serialize();

        let (parsed, _) = RconPacket::try_deserialize(&serialized).unwrap().unwrap();
        assert_eq!(parsed.body_as_str().unwrap(), unicode_text);
    }
}
