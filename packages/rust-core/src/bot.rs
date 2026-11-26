//! Minecraft Chunk-Loader Bot Engine на нативных TCP пакетах.
//! Высокопроизводительный сервис создания и телепортации ботов на сервере
//! для постоянной прогрузки ферм и чанков (chunk loader bots).

use std::collections::HashMap;
use std::io::{Cursor, Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use flate2::read::ZlibDecoder;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::{mpsc, Mutex, RwLock};
use uuid::Uuid;

/// Ошибки при работе с Minecraft-ботом
#[derive(Error, Debug)]
pub enum BotError {
    #[error("Сетевая ошибка ввода-вывода: {0}")]
    Io(#[from] std::io::Error),

    #[error("Ошибка протокола Minecraft: {0}")]
    Protocol(String),

    #[error("Бот с ID '{0}' не найден")]
    NotFound(String),

    #[error("Бот уже запущен или зарегистрирован: {0}")]
    AlreadyRunning(String),

    #[error("Ошибка декомпрессии пакета zlib: {0}")]
    Decompression(String),

    #[error("Ошибка сжатия пакета zlib: {0}")]
    Compression(String),

    #[error("Таймаут подключения к серверу {0}")]
    ConnectionTimeout(String),
}

/// Конфигурация Minecraft Chunk-Loader бота
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MinecraftBotConfig {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub spawn_x: f64,
    pub spawn_y: f64,
    pub spawn_z: f64,
    pub stay_online: bool,
    #[serde(default = "default_protocol_version")]
    pub protocol_version: i32,
}

fn default_protocol_version() -> i32 {
    765 // Minecraft 1.20.4
}

impl Default for MinecraftBotConfig {
    fn default() -> Self {
        Self {
            host: "127.0.0.1".to_string(),
            port: 25565,
            username: String::new(),
            spawn_x: 0.0,
            spawn_y: 64.0,
            spawn_z: 0.0,
            stay_online: true,
            protocol_version: 765,
        }
    }
}

/// Текущий статус бота
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BotStatus {
    pub id: String,
    pub username: String,
    pub host: String,
    pub port: u16,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub connected: bool,
    pub state: String,
    pub uptime_secs: u64,
    pub last_keep_alive: Option<u64>,
}

/// Запись Minecraft VarInt в буфер байтов
pub fn write_varint(mut value: i32, buf: &mut Vec<u8>) {
    loop {
        if (value as u32 & !0x7F) == 0 {
            buf.push(value as u8);
            return;
        }
        buf.push(((value as u8) & 0x7F) | 0x80);
        value = ((value as u32) >> 7) as i32;
    }
}

/// Чтение Minecraft VarInt из среза байтов
pub fn read_varint_from_slice(slice: &[u8]) -> Result<(i32, usize), BotError> {
    let mut num_read = 0;
    let mut result = 0i32;

    for &byte in slice {
        let value = (byte & 0x7F) as i32;
        result |= value << (7 * num_read);
        num_read += 1;
        if num_read > 5 {
            return Err(BotError::Protocol("VarInt превышает 5 байт".to_string()));
        }
        if (byte & 0x80) == 0 {
            return Ok((result, num_read));
        }
    }

    Err(BotError::Protocol("Неполный срез для VarInt".to_string()))
}

/// Асинхронное чтение VarInt из сетевого потока
pub async fn read_varint_async<R: AsyncReadExt + Unpin>(reader: &mut R) -> Result<i32, BotError> {
    let mut num_read = 0;
    let mut result = 0i32;

    loop {
        let mut byte = [0u8; 1];
        reader.read_exact(&mut byte).await.map_err(BotError::Io)?;
        let val = (byte[0] & 0x7F) as i32;
        result |= val << (7 * num_read);
        num_read += 1;
        if num_read > 5 {
            return Err(BotError::Protocol("VarInt превышает 5 байт".to_string()));
        }
        if (byte[0] & 0x80) == 0 {
            return Ok(result);
        }
    }
}

/// Запись строки в буфер протокола Minecraft (VarInt length + UTF-8 bytes)
pub fn write_string(s: &str, buf: &mut Vec<u8>) {
    let bytes = s.as_bytes();
    write_varint(bytes.len() as i32, buf);
    buf.extend_from_slice(bytes);
}

/// Чтение строки из среза байтов
pub fn read_string_from_slice(slice: &[u8]) -> Result<(String, usize), BotError> {
    let (len, varint_len) = read_varint_from_slice(slice)?;
    if len < 0 {
        return Err(BotError::Protocol("Отрицательная длина строки".to_string()));
    }
    let str_len = len as usize;
    if slice.len() < varint_len + str_len {
        return Err(BotError::Protocol("Буфер слишком короткий для строки".to_string()));
    }
    let s = std::str::from_utf8(&slice[varint_len..varint_len + str_len])
        .map_err(|e| BotError::Protocol(format!("Некорректный UTF-8: {e}")))?
        .to_string();
    Ok((s, varint_len + str_len))
}

/// Упаковка пакета без сжатия: [Packet Length (VarInt)] [Packet ID (VarInt)] [Payload]
pub fn encode_packet(packet_id: i32, payload: &[u8]) -> Vec<u8> {
    let mut body = Vec::with_capacity(5 + payload.len());
    write_varint(packet_id, &mut body);
    body.extend_from_slice(payload);

    let mut packet = Vec::with_capacity(5 + body.len());
    write_varint(body.len() as i32, &mut packet);
    packet.extend_from_slice(&body);
    packet
}

/// Упаковка пакета с поддержкой сжатия zlib
pub fn encode_compressed_packet(packet_id: i32, payload: &[u8], threshold: i32) -> Result<Vec<u8>, BotError> {
    let mut uncompressed = Vec::with_capacity(5 + payload.len());
    write_varint(packet_id, &mut uncompressed);
    uncompressed.extend_from_slice(payload);

    if (uncompressed.len() as i32) < threshold {
        // Ниже порога — отправка без сжатия с Data Length = 0
        let mut inner = Vec::with_capacity(5 + uncompressed.len());
        write_varint(0, &mut inner);
        inner.extend_from_slice(&uncompressed);

        let mut packet = Vec::with_capacity(5 + inner.len());
        write_varint(inner.len() as i32, &mut packet);
        packet.extend_from_slice(&inner);
        Ok(packet)
    } else {
        // Выше порога — сжатие zlib
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
        encoder
            .write_all(&uncompressed)
            .map_err(|e| BotError::Compression(e.to_string()))?;
        let compressed = encoder
            .finish()
            .map_err(|e| BotError::Compression(e.to_string()))?;

        let mut inner = Vec::with_capacity(5 + compressed.len());
        write_varint(uncompressed.len() as i32, &mut inner);
        inner.extend_from_slice(&compressed);

        let mut packet = Vec::with_capacity(5 + inner.len());
        write_varint(inner.len() as i32, &mut packet);
        packet.extend_from_slice(&inner);
        Ok(packet)
    }
}

/// Создание пакета Handshake:
/// ID = 0x00, Protocol Version, Server Address, Server Port, Next State (2 = Login)
pub fn build_handshake_packet(protocol_version: i32, host: &str, port: u16, next_state: i32) -> Vec<u8> {
    let mut payload = Vec::new();
    write_varint(protocol_version, &mut payload);
    write_string(host, &mut payload);
    payload.extend_from_slice(&port.to_be_bytes());
    write_varint(next_state, &mut payload);
    encode_packet(0x00, &payload)
}

/// Создание пакета Login Start (ID = 0x00 в состоянии Login)
pub fn build_login_start_packet(username: &str, player_uuid: Uuid) -> Vec<u8> {
    let mut payload = Vec::new();
    write_string(username, &mut payload);
    payload.extend_from_slice(player_uuid.as_bytes());
    encode_packet(0x00, &payload)
}

/// Создание ответа KeepAlive Pong (Packet ID = 0x15 в Play для 1.20.4)
pub fn build_keep_alive_response(
    keep_alive_id: i64,
    packet_id: i32,
    compression_threshold: i32,
) -> Result<Vec<u8>, BotError> {
    let payload = keep_alive_id.to_be_bytes().to_vec();
    if compression_threshold >= 0 {
        encode_compressed_packet(packet_id, &payload, compression_threshold)
    } else {
        Ok(encode_packet(packet_id, &payload))
    }
}

/// Создание пакета Client Position (ID = 0x17 в Play):
/// x: f64, y: f64, z: f64, on_ground: bool
/// Удерживает чанк вокруг координат активным в памяти сервера Minecraft
pub fn build_player_position_packet(
    x: f64,
    y: f64,
    z: f64,
    on_ground: bool,
    packet_id: i32,
    compression_threshold: i32,
) -> Result<Vec<u8>, BotError> {
    let mut payload = Vec::with_capacity(25);
    payload.extend_from_slice(&x.to_be_bytes());
    payload.extend_from_slice(&y.to_be_bytes());
    payload.extend_from_slice(&z.to_be_bytes());
    payload.push(if on_ground { 1 } else { 0 });

    if compression_threshold >= 0 {
        encode_compressed_packet(packet_id, &payload, compression_threshold)
    } else {
        Ok(encode_packet(packet_id, &payload))
    }
}

/// Максимальный размер распакованного пакета Minecraft (8 МиБ) для защиты от zip-бомб.
const MAX_UNCOMPRESSED_PACKET_SIZE: usize = 8 * 1024 * 1024;

/// Чтение и распаковка сырого пакета из сетевого потока
pub async fn read_raw_packet_async<R: AsyncReadExt + Unpin>(
    reader: &mut R,
    compression_threshold: i32,
) -> Result<(i32, Vec<u8>), BotError> {
    let packet_len = read_varint_async(reader).await?;
    if packet_len <= 0 || packet_len > 2_097_152 {
        return Err(BotError::Protocol(format!("Недопустимый размер пакета: {packet_len}")));
    }

    let mut raw_buf = vec![0u8; packet_len as usize];
    reader.read_exact(&mut raw_buf).await.map_err(BotError::Io)?;

    if compression_threshold < 0 {
        let (packet_id, id_len) = read_varint_from_slice(&raw_buf)?;
        let payload = raw_buf[id_len..].to_vec();
        Ok((packet_id, payload))
    } else {
        let (data_len, data_len_bytes) = read_varint_from_slice(&raw_buf)?;
        let remaining = &raw_buf[data_len_bytes..];

        if data_len == 0 {
            // Без сжатия
            let (packet_id, id_len) = read_varint_from_slice(remaining)?;
            let payload = remaining[id_len..].to_vec();
            Ok((packet_id, payload))
        } else {
            if data_len < 0 || (data_len as usize) > MAX_UNCOMPRESSED_PACKET_SIZE {
                return Err(BotError::Decompression(format!(
                    "Недопустимый размер распакованного пакета: {data_len}"
                )));
            }

            // Сжато zlib с ограничением максимального объема распаковки
            let decoder = ZlibDecoder::new(Cursor::new(remaining));
            let mut limited_reader = decoder.take((MAX_UNCOMPRESSED_PACKET_SIZE + 1) as u64);
            let mut decompressed = Vec::with_capacity((data_len as usize).min(65_536));
            limited_reader
                .read_to_end(&mut decompressed)
                .map_err(|e| BotError::Decompression(e.to_string()))?;

            if decompressed.len() > MAX_UNCOMPRESSED_PACKET_SIZE {
                return Err(BotError::Decompression(format!(
                    "Распакованный пакет превышает лимит {} байт",
                    MAX_UNCOMPRESSED_PACKET_SIZE
                )));
            }

            let (packet_id, id_len) = read_varint_from_slice(&decompressed)?;
            let payload = decompressed[id_len..].to_vec();
            Ok((packet_id, payload))
        }
    }
}

/// Команды управления ботом в реальном времени
enum BotCommand {
    Teleport { x: f64, y: f64, z: f64 },
    Stop,
}

/// Внутренний дескриптор запущенного бота
struct ActiveBotHandle {
    status: Arc<RwLock<BotStatus>>,
    cmd_tx: mpsc::Sender<BotCommand>,
    shutdown_flag: Arc<AtomicBool>,
}

/// Менеджер Minecraft Chunk-Loader ботов
pub struct BotFarmManager {
    bots: Arc<Mutex<HashMap<String, ActiveBotHandle>>>,
}

impl Default for BotFarmManager {
    fn default() -> Self {
        Self::new()
    }
}

impl BotFarmManager {
    pub fn new() -> Self {
        Self {
            bots: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Запуск нового chunk loader бота
    pub async fn spawn_bot(&self, config: MinecraftBotConfig) -> Result<String, BotError> {
        let trimmed_username = config.username.trim().to_string();
        if trimmed_username.is_empty() {
            return Err(BotError::Protocol("Имя пользователя бота не задано".to_string()));
        }

        let bot_id = format!("{}_{}", trimmed_username, config.port);

        let mut lock = self.bots.lock().await;
        if lock.contains_key(&bot_id) {
            return Err(BotError::AlreadyRunning(bot_id));
        }

        let (cmd_tx, cmd_rx) = mpsc::channel::<BotCommand>(32);
        let shutdown_flag = Arc::new(AtomicBool::new(false));

        let initial_status = BotStatus {
            id: bot_id.clone(),
            username: trimmed_username.clone(),
            host: config.host.clone(),
            port: config.port,
            x: config.spawn_x,
            y: config.spawn_y,
            z: config.spawn_z,
            connected: false,
            state: "Connecting".to_string(),
            uptime_secs: 0,
            last_keep_alive: None,
        };

        let status_arc = Arc::new(RwLock::new(initial_status));

        let handle = ActiveBotHandle {
            status: Arc::clone(&status_arc),
            cmd_tx,
            shutdown_flag: Arc::clone(&shutdown_flag),
        };

        lock.insert(bot_id.clone(), handle);
        drop(lock);

        // Фоновая асинхронная задача сетевого бота
        let b_id = bot_id.clone();
        let mut b_cfg = config;
        b_cfg.username = trimmed_username;
        let b_status = Arc::clone(&status_arc);
        let b_shutdown = Arc::clone(&shutdown_flag);
        let b_bots = Arc::clone(&self.bots);

        tokio::spawn(async move {
            run_bot_loop(b_id, b_cfg, b_status, b_shutdown, cmd_rx, b_bots).await;
        });

        Ok(bot_id)
    }

    /// Телепортация бота на новые координаты прогрузки
    pub async fn teleport_bot(&self, bot_id: &str, x: f64, y: f64, z: f64) -> Result<(), BotError> {
        let lock = self.bots.lock().await;
        if let Some(bot) = lock.get(bot_id) {
            bot.cmd_tx
                .send(BotCommand::Teleport { x, y, z })
                .await
                .map_err(|_| BotError::Protocol("Канал управления ботом закрыт".to_string()))?;

            let mut st = bot.status.write().await;
            st.x = x;
            st.y = y;
            st.z = z;
            Ok(())
        } else {
            Err(BotError::NotFound(bot_id.to_string()))
        }
    }

    /// Получение списка всех зарегистрированных ботов и их статусов
    pub async fn list_bots(&self) -> Vec<BotStatus> {
        let lock = self.bots.lock().await;
        let mut list = Vec::new();
        for bot in lock.values() {
            let st = bot.status.read().await;
            list.push(st.clone());
        }
        list
    }

    /// Остановка и удаление бота
    pub async fn stop_bot(&self, bot_id: &str) -> Result<(), BotError> {
        let mut lock = self.bots.lock().await;
        if let Some(bot) = lock.remove(bot_id) {
            bot.shutdown_flag.store(true, Ordering::SeqCst);
            let _ = bot.cmd_tx.send(BotCommand::Stop).await;
            let mut st = bot.status.write().await;
            st.connected = false;
            st.state = "Stopped".to_string();
            Ok(())
        } else {
            Err(BotError::NotFound(bot_id.to_string()))
        }
    }
}

/// Глобальный менеджер ботов
pub static GLOBAL_BOT_MANAGER: Lazy<BotFarmManager> = Lazy::new(BotFarmManager::new);

/// Удаляет бота из карты активных ботов при завершении сетевого цикла,
/// только если в карте всё ещё находится именно этот экземпляр задачи.
async fn remove_bot_entry(
    bots: &Arc<Mutex<HashMap<String, ActiveBotHandle>>>,
    bot_id: &str,
    shutdown_flag: &Arc<AtomicBool>,
) {
    let mut lock = bots.lock().await;
    if let Some(existing) = lock.get(bot_id) {
        if Arc::ptr_eq(&existing.shutdown_flag, shutdown_flag) {
            lock.remove(bot_id);
        }
    }
}

/// Проверяет, является ли ID пакета Clientbound KeepAlive в фазе Play (1.18–1.21+).
fn is_play_keep_alive_packet(packet_id: i32) -> bool {
    matches!(packet_id, 0x20 | 0x21 | 0x23 | 0x24 | 0x26 | 0x27)
}

/// Основной сетевой цикл бота Minecraft
async fn run_bot_loop(
    bot_id: String,
    config: MinecraftBotConfig,
    status: Arc<RwLock<BotStatus>>,
    shutdown_flag: Arc<AtomicBool>,
    mut cmd_rx: mpsc::Receiver<BotCommand>,
    bots: Arc<Mutex<HashMap<String, ActiveBotHandle>>>,
) {
    let start_time = Instant::now();
    let addr = format!("{}:{}", config.host, config.port);

    // Подключение к серверу с таймаутом 7 секунд
    let stream_result = tokio::time::timeout(Duration::from_secs(7), TcpStream::connect(&addr)).await;
    let mut stream = match stream_result {
        Ok(Ok(s)) => s,
        Ok(Err(e)) => {
            {
                let mut st = status.write().await;
                st.state = format!("Ошибка подключения: {e}");
                st.connected = false;
            }
            remove_bot_entry(&bots, &bot_id, &shutdown_flag).await;
            return;
        }
        Err(_) => {
            {
                let mut st = status.write().await;
                st.state = "Таймаут подключения".to_string();
                st.connected = false;
            }
            remove_bot_entry(&bots, &bot_id, &shutdown_flag).await;
            return;
        }
    };

    // 1. Отправка Handshake (Next State = 2 Login)
    let handshake = build_handshake_packet(config.protocol_version, &config.host, config.port, 2);
    if let Err(e) = stream.write_all(&handshake).await {
        {
            let mut st = status.write().await;
            st.state = format!("Сбой Handshake: {e}");
            st.connected = false;
        }
        remove_bot_entry(&bots, &bot_id, &shutdown_flag).await;
        return;
    }

    // 2. Отправка Login Start
    let bot_uuid = Uuid::new_v4();
    let login_start = build_login_start_packet(&config.username, bot_uuid);
    if let Err(e) = stream.write_all(&login_start).await {
        {
            let mut st = status.write().await;
            st.state = format!("Сбой Login Start: {e}");
            st.connected = false;
        }
        remove_bot_entry(&bots, &bot_id, &shutdown_flag).await;
        return;
    }

    let (mut reader, mut writer) = stream.into_split();
    let mut compression_threshold: i32 = -1;
    let mut in_play = false;

    // 3. Обработка фазы Login
    while !in_play && !shutdown_flag.load(Ordering::SeqCst) {
        match read_raw_packet_async(&mut reader, compression_threshold).await {
            Ok((packet_id, payload)) => {
                match packet_id {
                    // Set Compression
                    0x03 => {
                        if let Ok((threshold, _)) = read_varint_from_slice(&payload) {
                            compression_threshold = threshold;
                        }
                    }
                    // Login Success
                    0x02 => {
                        if config.protocol_version >= 764 {
                            // 1.20.2+: отправляем Login Acknowledged (0x03) и проходим Configuration phase
                            let ack = if compression_threshold >= 0 {
                                encode_compressed_packet(0x03, &[], compression_threshold)
                            } else {
                                Ok(encode_packet(0x03, &[]))
                            };
                            if let Ok(pkt) = ack {
                                let _ = writer.write_all(&pkt).await;
                            }
                            while !in_play && !shutdown_flag.load(Ordering::SeqCst) {
                                match read_raw_packet_async(&mut reader, compression_threshold).await {
                                    Ok((cfg_id, _cfg_payload)) => {
                                        // Finish Configuration: 0x02 (1.20.2-1.20.4) или 0x03 (1.20.5+)
                                        if cfg_id == 0x02 || cfg_id == 0x03 {
                                            let ack_id = if config.protocol_version >= 766 { 0x03 } else { 0x02 };
                                            let fin_ack = if compression_threshold >= 0 {
                                                encode_compressed_packet(ack_id, &[], compression_threshold)
                                            } else {
                                                Ok(encode_packet(ack_id, &[]))
                                            };
                                            if let Ok(pkt) = fin_ack {
                                                let _ = writer.write_all(&pkt).await;
                                            }
                                            in_play = true;
                                        }
                                    }
                                    Err(_) => {
                                        remove_bot_entry(&bots, &bot_id, &shutdown_flag).await;
                                        return;
                                    }
                                }
                            }
                        } else {
                            in_play = true;
                        }
                        if in_play {
                            let mut st = status.write().await;
                            st.connected = true;
                            st.state = "Online (Chunk Loader Active)".to_string();
                        }
                    }
                    // Disconnect (Login)
                    0x00 => {
                        let reason = read_string_from_slice(&payload)
                            .map(|(s, _)| s)
                            .unwrap_or_else(|_| "Unknown reason".to_string());
                        {
                            let mut st = status.write().await;
                            st.state = format!("Отключен сервером: {reason}");
                            st.connected = false;
                        }
                        remove_bot_entry(&bots, &bot_id, &shutdown_flag).await;
                        return;
                    }
                    _ => {
                        // Другие пакеты авторизации (Login Plugin Request и т.п.)
                    }
                }
            }
            Err(e) => {
                {
                    let mut st = status.write().await;
                    st.state = format!("Ошибка фазы авторизации: {e}");
                    st.connected = false;
                }
                remove_bot_entry(&bots, &bot_id, &shutdown_flag).await;
                return;
            }
        }
    }

    // 4. Фаза Play: поддержание чанка в памяти и ответы на KeepAlive
    let mut pos_x = config.spawn_x;
    let mut pos_y = config.spawn_y;
    let mut pos_z = config.spawn_z;

    // Первичная фиксация координат на сервере
    if let Ok(pos_pkt) = build_player_position_packet(pos_x, pos_y, pos_z, true, 0x17, compression_threshold) {
        let _ = writer.write_all(&pos_pkt).await;
    }

    let mut position_interval = tokio::time::interval(Duration::from_secs(3));

    loop {
        if shutdown_flag.load(Ordering::SeqCst) {
            break;
        }

        tokio::select! {
            // Прием входящих сетевых пакетов (KeepAlive и т.д.)
            pkt_res = read_raw_packet_async(&mut reader, compression_threshold) => {
                match pkt_res {
                    Ok((packet_id, payload)) => {
                        if is_play_keep_alive_packet(packet_id) && payload.len() == 8 {
                            if let Ok(bytes) = <[u8; 8]>::try_from(&payload[0..8]) {
                                let keep_alive_id = i64::from_be_bytes(bytes);
                                // Ответ KeepAlive Pong (0x15 для 1.20.4)
                                if let Ok(pong) = build_keep_alive_response(keep_alive_id, 0x15, compression_threshold) {
                                    let _ = writer.write_all(&pong).await;
                                }
                                let mut st = status.write().await;
                                let now_secs = SystemTime::now()
                                    .duration_since(UNIX_EPOCH)
                                    .unwrap_or_default()
                                    .as_secs();
                                st.last_keep_alive = Some(now_secs);
                                st.uptime_secs = start_time.elapsed().as_secs();
                            }
                        } else if packet_id == 0x1D || packet_id == 0x1A {
                            // Disconnect packet в Play
                            let mut st = status.write().await;
                            st.connected = false;
                            st.state = "Отключен сервером".to_string();
                            break;
                        }
                    }
                    Err(_) => {
                        // Разрыв сетевого соединения
                        let mut st = status.write().await;
                        st.connected = false;
                        st.state = "Сетевое соединение разорвано".to_string();
                        break;
                    }
                }
            }

            // Периодическое подтверждение позиции для прогрузки чанка
            _ = position_interval.tick() => {
                if let Ok(pos_pkt) = build_player_position_packet(pos_x, pos_y, pos_z, true, 0x17, compression_threshold) {
                    let _ = writer.write_all(&pos_pkt).await;
                }
                let mut st = status.write().await;
                st.uptime_secs = start_time.elapsed().as_secs();
            }

            // Команды управления извне (телепортация, стоп)
            cmd = cmd_rx.recv() => {
                match cmd {
                    Some(BotCommand::Teleport { x, y, z }) => {
                        pos_x = x;
                        pos_y = y;
                        pos_z = z;
                        if let Ok(pos_pkt) = build_player_position_packet(pos_x, pos_y, pos_z, true, 0x17, compression_threshold) {
                            let _ = writer.write_all(&pos_pkt).await;
                        }
                    }
                    Some(BotCommand::Stop) | None => {
                        break;
                    }
                }
            }
        }
    }

    {
        let mut st = status.write().await;
        st.connected = false;
        st.state = "Остановлен".to_string();
    }
    remove_bot_entry(&bots, &bot_id, &shutdown_flag).await;
}

// -----------------------------------------------------------------------------
// Unit-тесты
// -----------------------------------------------------------------------------
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_varint_encoding_decoding() {
        let test_cases = vec![
            (0i32, vec![0x00]),
            (1i32, vec![0x01]),
            (127i32, vec![0x7f]),
            (128i32, vec![0x80, 0x01]),
            (255i32, vec![0xff, 0x01]),
            (2147483647i32, vec![0xff, 0xff, 0xff, 0xff, 0x07]),
            (-1i32, vec![0xff, 0xff, 0xff, 0xff, 0x0f]),
        ];

        for (val, expected_bytes) in test_cases {
            let mut buf = Vec::new();
            write_varint(val, &mut buf);
            assert_eq!(buf, expected_bytes, "Ошибка кодирования VarInt для {}", val);

            let (decoded, len) = read_varint_from_slice(&buf).expect("Сбой декодирования VarInt");
            assert_eq!(decoded, val);
            assert_eq!(len, buf.len());
        }
    }

    #[test]
    fn test_handshake_packet_serialization() {
        let host = "127.0.0.1";
        let port = 25565u16;
        let protocol_version = 765;
        let next_state = 2; // Login

        let packet = build_handshake_packet(protocol_version, host, port, next_state);
        assert!(!packet.is_empty());

        // Читаем длину пакета
        let (packet_len, len_bytes) = read_varint_from_slice(&packet).unwrap();
        assert_eq!(packet_len as usize, packet.len() - len_bytes);

        // Читаем ID пакета
        let body = &packet[len_bytes..];
        let (packet_id, id_bytes) = read_varint_from_slice(body).unwrap();
        assert_eq!(packet_id, 0x00);

        // Читаем Protocol Version
        let payload = &body[id_bytes..];
        let (read_proto, proto_bytes) = read_varint_from_slice(payload).unwrap();
        assert_eq!(read_proto, protocol_version);

        // Читаем Server Address
        let addr_slice = &payload[proto_bytes..];
        let (read_addr, addr_bytes) = read_string_from_slice(addr_slice).unwrap();
        assert_eq!(read_addr, host);

        // Читаем Server Port
        let port_slice = &addr_slice[addr_bytes..];
        assert!(port_slice.len() >= 2);
        let read_port = u16::from_be_bytes([port_slice[0], port_slice[1]]);
        assert_eq!(read_port, port);

        // Читаем Next State
        let state_slice = &port_slice[2..];
        let (read_state, _) = read_varint_from_slice(state_slice).unwrap();
        assert_eq!(read_state, next_state);
    }

    #[test]
    fn test_login_start_packet_serialization() {
        let username = "FarmBot_Chunk1";
        let bot_uuid = Uuid::new_v4();

        let packet = build_login_start_packet(username, bot_uuid);
        assert!(!packet.is_empty());

        let (packet_len, len_bytes) = read_varint_from_slice(&packet).unwrap();
        assert_eq!(packet_len as usize, packet.len() - len_bytes);

        let body = &packet[len_bytes..];
        let (packet_id, id_bytes) = read_varint_from_slice(body).unwrap();
        assert_eq!(packet_id, 0x00);

        let (read_name, name_bytes) = read_string_from_slice(&body[id_bytes..]).unwrap();
        assert_eq!(read_name, username);

        let uuid_bytes = &body[id_bytes + name_bytes..];
        assert_eq!(uuid_bytes.len(), 16);
        assert_eq!(uuid_bytes, bot_uuid.as_bytes());
    }

    #[test]
    fn test_keep_alive_response_pong() {
        let keep_alive_id = 987654321012345678i64;
        let packet_id = 0x15;

        // Без сжатия
        let pong = build_keep_alive_response(keep_alive_id, packet_id, -1).unwrap();
        assert!(!pong.is_empty());

        let (len, len_bytes) = read_varint_from_slice(&pong).unwrap();
        let body = &pong[len_bytes..];
        let (pid, id_bytes) = read_varint_from_slice(body).unwrap();
        assert_eq!(pid, packet_id);

        let received_id = i64::from_be_bytes(body[id_bytes..id_bytes + 8].try_into().unwrap());
        assert_eq!(received_id, keep_alive_id);
    }

    #[test]
    fn test_player_position_packet() {
        let x = 125.5f64;
        let y = 68.0f64;
        let z = -250.25f64;
        let on_ground = true;
        let packet_id = 0x17;

        let packet = build_player_position_packet(x, y, z, on_ground, packet_id, -1).unwrap();
        let (len, len_bytes) = read_varint_from_slice(&packet).unwrap();
        let body = &packet[len_bytes..];
        let (pid, id_bytes) = read_varint_from_slice(body).unwrap();
        assert_eq!(pid, packet_id);

        let payload = &body[id_bytes..];
        assert_eq!(payload.len(), 25);
        let rx = f64::from_be_bytes(payload[0..8].try_into().unwrap());
        let ry = f64::from_be_bytes(payload[8..16].try_into().unwrap());
        let rz = f64::from_be_bytes(payload[16..24].try_into().unwrap());
        let rg = payload[24] == 1;

        assert_eq!(rx, x);
        assert_eq!(ry, y);
        assert_eq!(rz, z);
        assert_eq!(rg, on_ground);
    }

    #[tokio::test]
    async fn test_bot_manager_lifecycle() {
        let manager = BotFarmManager::new();
        let cfg = MinecraftBotConfig {
            host: "127.0.0.1".to_string(),
            port: 65530, // Порт без сервера, проверим регистрацию и статус
            username: "TestBot_1".to_string(),
            spawn_x: 100.0,
            spawn_y: 64.0,
            spawn_z: -100.0,
            stay_online: false,
            protocol_version: 765,
        };

        let bot_id = manager.spawn_bot(cfg).await.expect("Сбой запуска бота");
        assert_eq!(bot_id, "TestBot_1_65530");

        // Проверка в списке ботов
        let bots = manager.list_bots().await;
        assert_eq!(bots.len(), 1);
        assert_eq!(bots[0].username, "TestBot_1");
        assert_eq!(bots[0].x, 100.0);

        // Телепортация бота
        manager
            .teleport_bot(&bot_id, 200.0, 70.0, -300.0)
            .await
            .expect("Сбой телепортации");
        let bots_after_tp = manager.list_bots().await;
        assert_eq!(bots_after_tp[0].x, 200.0);
        assert_eq!(bots_after_tp[0].y, 70.0);
        assert_eq!(bots_after_tp[0].z, -300.0);

        // Остановка бота
        manager.stop_bot(&bot_id).await.expect("Сбой остановки бота");
        let bots_after_stop = manager.list_bots().await;
        assert!(bots_after_stop.is_empty());
    }

    #[tokio::test]
    async fn test_bot_rejects_empty_username() {
        let manager = BotFarmManager::new();
        let cfg = MinecraftBotConfig::default();
        assert!(cfg.username.is_empty());
        let res = manager.spawn_bot(cfg).await;
        assert!(matches!(res, Err(BotError::Protocol(_))));
    }

    #[test]
    fn test_keep_alive_packet_id_filter() {
        assert!(is_play_keep_alive_packet(0x24));
        assert!(is_play_keep_alive_packet(0x26));
        assert!(is_play_keep_alive_packet(0x21));
        assert!(!is_play_keep_alive_packet(0x01));
        assert!(!is_play_keep_alive_packet(0x5E));
    }

    #[tokio::test]
    async fn test_read_raw_packet_rejects_oversized_decompression() {
        let mut raw = Vec::new();
        let mut inner = Vec::new();
        write_varint((MAX_UNCOMPRESSED_PACKET_SIZE as i32) + 100, &mut inner);
        inner.extend_from_slice(&[0x78, 0x9c]);
        write_varint(inner.len() as i32, &mut raw);
        raw.extend_from_slice(&inner);

        let mut cursor = Cursor::new(raw);
        let res = read_raw_packet_async(&mut cursor, 256).await;
        assert!(matches!(res, Err(BotError::Decompression(_))));
    }
}
