//! Модуль интеграции и управления ByeDPI (ciadpi.exe).
//!
//! Отвечает за:
//! - Формирование аргументов командной строки для запуска процесса `ciadpi.exe`
//! - Валидацию и асинхронную проверку работоспособности SOCKS5 прокси (RFC 1928)
//! - Точный расчет сетевой задержки (latency) и контроль таймаутов

use std::fmt;
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::time::timeout;

pub const SOCKS_VERSION: u8 = 0x05;
pub const AUTH_METHOD_NONE: u8 = 0x00;
pub const AUTH_METHOD_NO_ACCEPTABLE: u8 = 0xFF;
pub const SOCKS5_CLIENT_GREETING: [u8; 3] = [SOCKS_VERSION, 0x01, AUTH_METHOD_NONE];
pub const SOCKS5_RESPONSE_LEN: usize = 2;

#[derive(Debug)]
pub enum ByeDpiError {
    Io(std::io::Error),
    Timeout { timeout_ms: u64 },
    InvalidProtocolVersion { expected: u8, actual: u8 },
    NoAcceptableAuthMethod,
    UnexpectedAuthMethod(u8),
    IncompleteResponse {
        expected_bytes: usize,
        received_bytes: usize,
    },
    InvalidAddress(String),
}

impl fmt::Display for ByeDpiError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(err) => write!(f, "Ошибка сетевого сокета: {err}"),
            Self::Timeout { timeout_ms } => {
                write!(f, "Превышен таймаут подключения ({timeout_ms} мс)")
            }
            Self::InvalidProtocolVersion { expected, actual } => {
                write!(
                    f,
                    "Некорректная версия SOCKS протокола: ожидалась 0x{expected:02X}, получена 0x{actual:02X}"
                )
            }
            Self::NoAcceptableAuthMethod => {
                write!(f, "SOCKS5 сервер требует аутентификацию (0xFF)")
            }
            Self::UnexpectedAuthMethod(method) => {
                write!(
                    f,
                    "SOCKS5 сервер запросил непредусмотренный метод аутентификации: 0x{method:02X}"
                )
            }
            Self::IncompleteResponse {
                expected_bytes,
                received_bytes,
            } => {
                write!(
                    f,
                    "Неполный ответ сервера: получено {received_bytes} байт из {expected_bytes}"
                )
            }
            Self::InvalidAddress(addr) => write!(f, "Некорректный адрес хоста/порта: {addr}"),
        }
    }
}

impl std::error::Error for ByeDpiError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Io(err) => Some(err),
            _ => None,
        }
    }
}

impl From<std::io::Error> for ByeDpiError {
    fn from(err: std::io::Error) -> Self {
        Self::Io(err)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ByeDpiMode {
    Default,
    Split(String),
    Disorder(String),
    Fake(String),
    Custom(Vec<String>),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ByeDpiConfig {
    pub ip: String,
    pub port: u16,
    pub mode: ByeDpiMode,
    pub ttl: Option<u8>,
    pub extra_args: Vec<String>,
}

impl Default for ByeDpiConfig {
    fn default() -> Self {
        Self {
            ip: "127.0.0.1".to_string(),
            port: 10808,
            mode: ByeDpiMode::Default,
            ttl: None,
            extra_args: Vec::new(),
        }
    }
}

impl ByeDpiConfig {
    pub fn new(ip: impl Into<String>, port: u16) -> Self {
        Self {
            ip: ip.into(),
            port,
            mode: ByeDpiMode::Default,
            ttl: None,
            extra_args: Vec::new(),
        }
    }

    pub fn with_ttl(mut self, ttl: u8) -> Self {
        self.ttl = Some(ttl);
        self
    }

    pub fn with_mode(mut self, mode: ByeDpiMode) -> Self {
        self.mode = mode;
        self
    }

    pub fn with_extra_args<I, S>(mut self, args: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        self.extra_args.extend(args.into_iter().map(Into::into));
        self
    }

    pub fn to_args(&self) -> Vec<String> {
        let mut args = Vec::new();

        args.push("-i".to_string());
        args.push(self.ip.clone());
        args.push("-p".to_string());
        args.push(self.port.to_string());

        if let Some(ttl) = self.ttl {
            args.push("--ttl".to_string());
            args.push(ttl.to_string());
        }

        match &self.mode {
            ByeDpiMode::Default => {
                args.push("--split".to_string());
                args.push("1".to_string());
                args.push("--disorder".to_string());
                args.push("3+s".to_string());
                args.push("--mod-http=h,d".to_string());
                args.push("--auto=torst".to_string());
                args.push("--tlsrec".to_string());
                args.push("1+s".to_string());
            }
            ByeDpiMode::Split(val) => {
                args.push("--split".to_string());
                args.push(val.clone());
            }
            ByeDpiMode::Disorder(val) => {
                args.push("--disorder".to_string());
                args.push(val.clone());
            }
            ByeDpiMode::Fake(val) => {
                args.push("--fake".to_string());
                args.push(val.clone());
            }
            ByeDpiMode::Custom(custom_args) => {
                args.extend(custom_args.clone());
            }
        }

        args.extend(self.extra_args.clone());
        args
    }

    pub fn to_cmd_string(&self) -> String {
        self.to_args().join(" ")
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Socks5HealthCheck {
    pub address: String,
    pub latency: Duration,
}

pub fn validate_server_response(response: &[u8; 2]) -> Result<(), ByeDpiError> {
    if response[0] != SOCKS_VERSION {
        return Err(ByeDpiError::InvalidProtocolVersion {
            expected: SOCKS_VERSION,
            actual: response[0],
        });
    }

    match response[1] {
        AUTH_METHOD_NONE => Ok(()),
        AUTH_METHOD_NO_ACCEPTABLE => Err(ByeDpiError::NoAcceptableAuthMethod),
        other => Err(ByeDpiError::UnexpectedAuthMethod(other)),
    }
}

pub async fn check_socks5_health(
    host: &str,
    port: u16,
    timeout_ms: u64,
) -> Result<Socks5HealthCheck, ByeDpiError> {
    let addr = format!("{host}:{port}");
    let duration = Duration::from_millis(timeout_ms);

    let check_future = async {
        let start_time = Instant::now();
        let mut stream = TcpStream::connect(&addr).await?;

        stream.write_all(&SOCKS5_CLIENT_GREETING).await?;
        stream.flush().await?;

        let mut response_buf = [0u8; SOCKS5_RESPONSE_LEN];
        let bytes_read = stream.read_exact(&mut response_buf).await?;

        if bytes_read != SOCKS5_RESPONSE_LEN {
            return Err(ByeDpiError::IncompleteResponse {
                expected_bytes: SOCKS5_RESPONSE_LEN,
                received_bytes: bytes_read,
            });
        }

        validate_server_response(&response_buf)?;

        let latency = start_time.elapsed();

        Ok(Socks5HealthCheck {
            address: addr.clone(),
            latency,
        })
    };

    match timeout(duration, check_future).await {
        Ok(res) => res,
        Err(_) => Err(ByeDpiError::Timeout { timeout_ms }),
    }
}

/// Экспорт формирования CLI аргументов для main.rs
pub fn build_cli_arguments(config: &ByeDpiConfig) -> Vec<String> {
    config.to_args()
}

/// Экспорт проверки доступности SOCKS5 для N-API lib.rs
pub async fn probe_socks5_handshake(
    host: &str,
    port: u16,
    timeout_ms: u64,
) -> Result<bool, ByeDpiError> {
    check_socks5_health(host, port, timeout_ms).await.map(|_| true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_rfc1928_greeting_buffer() {
        assert_eq!(SOCKS5_CLIENT_GREETING, [0x05, 0x01, 0x00]);
    }

    #[test]
    fn test_validate_server_response() {
        assert!(validate_server_response(&[0x05, 0x00]).is_ok());
        assert!(validate_server_response(&[0x05, 0xFF]).is_err());
    }

    #[test]
    fn test_default_config_args_generation() {
        let config = ByeDpiConfig::default();
        let args = config.to_args();

        assert_eq!(args[0], "-i");
        assert_eq!(args[1], "127.0.0.1");
        assert_eq!(args[2], "-p");
        assert_eq!(args[3], "10808");
    }
}
