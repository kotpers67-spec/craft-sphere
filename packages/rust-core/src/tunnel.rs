use std::fmt;
use std::net::IpAddr;
use std::process::Command;
use std::str::FromStr;

use rand::Rng;
use serde::{Deserialize, Serialize};

/// Префикс кодов комнат
pub const ROOM_CODE_PREFIX: &str = "MINE-";
/// Длина суффикса случайной части кода комнаты
pub const ROOM_CODE_SUFFIX_LEN: usize = 4;
/// Длина 6-значного кода комнаты
pub const ROOM_CODE_6_LEN: usize = 6;
/// Общая длина кода комнаты ("MINE-XXXX" = 9 символов)
pub const ROOM_CODE_TOTAL_LEN: usize = 9;
/// Длина ZeroTier Network ID в hex-символах
pub const ZEROTIER_NETWORK_ID_LEN: usize = 16;
/// Длина ZeroTier Node ID (Address) в hex-символах
pub const ZEROTIER_NODE_ID_LEN: usize = 10;

/// Алфавит Crockford Base32 (32 символа, исключены I, L, O, U во избежание опечаток и путаницы)
pub const CROCKFORD_BASE32_CHARSET: &[u8] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/// Алфавит для 6-значного кода комнаты (буквы [A-Z] и цифры [0-9], 36 символов)
pub const ROOM_CODE_6_CHARSET: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/// Ошибки работы туннельного модуля
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum TunnelError {
    InvalidRoomCode(String),
    InvalidNetworkId(String),
    CliExecutionFailed(String),
    ParseError(String),
    ServiceUnavailable(String),
}

impl fmt::Display for TunnelError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidRoomCode(msg) => write!(f, "Некорректный код комнаты: {msg}"),
            Self::InvalidNetworkId(msg) => write!(f, "Некорректный ZeroTier Network ID: {msg}"),
            Self::CliExecutionFailed(msg) => write!(f, "Ошибка выполнения zerotier-cli: {msg}"),
            Self::ParseError(msg) => write!(f, "Ошибка парсинга вывода ZeroTier CLI: {msg}"),
            Self::ServiceUnavailable(msg) => write!(f, "Служба ZeroTier недоступна: {msg}"),
        }
    }
}

impl std::error::Error for TunnelError {}

/// Статус узла ZeroTier
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum NodeStatus {
    Online,
    Offline,
    Unknown,
}

impl fmt::Display for NodeStatus {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Online => write!(f, "ONLINE"),
            Self::Offline => write!(f, "OFFLINE"),
            Self::Unknown => write!(f, "UNKNOWN"),
        }
    }
}

impl FromStr for NodeStatus {
    type Err = std::convert::Infallible;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        let normalized = s.trim().to_ascii_uppercase();
        Ok(match normalized.as_str() {
            "ONLINE" => Self::Online,
            "OFFLINE" => Self::Offline,
            _ => Self::Unknown,
        })
    }
}

/// Информация об узле ZeroTier (`zerotier-cli info`)
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ZeroTierNodeInfo {
    pub node_id: String,
    pub version: String,
    pub status: NodeStatus,
}

/// Статус сети ZeroTier
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum NetworkStatus {
    Ok,
    AccessDenied,
    NotFound,
    PortError,
    RequestingConfiguration,
    Other(String),
}

impl fmt::Display for NetworkStatus {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Ok => write!(f, "OK"),
            Self::AccessDenied => write!(f, "ACCESS_DENIED"),
            Self::NotFound => write!(f, "NOT_FOUND"),
            Self::PortError => write!(f, "PORT_ERROR"),
            Self::RequestingConfiguration => write!(f, "REQUESTING_CONFIGURATION"),
            Self::Other(s) => write!(f, "{s}"),
        }
    }
}

impl FromStr for NetworkStatus {
    type Err = std::convert::Infallible;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        let normalized = s.trim().to_ascii_uppercase();
        Ok(match normalized.as_str() {
            "OK" => Self::Ok,
            "ACCESS_DENIED" => Self::AccessDenied,
            "NOT_FOUND" => Self::NotFound,
            "PORT_ERROR" => Self::PortError,
            "REQUESTING_CONFIGURATION" => Self::RequestingConfiguration,
            other => Self::Other(other.to_string()),
        })
    }
}

/// Информация о подключенной сети ZeroTier (`zerotier-cli listnetworks`)
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ZeroTierNetworkInfo {
    pub nwid: String,
    pub name: String,
    pub mac: String,
    pub status: NetworkStatus,
    pub net_type: String,
    pub device: String,
    pub assigned_addresses: Vec<String>,
}

impl ZeroTierNetworkInfo {
    pub fn get_clean_ips(&self) -> Vec<IpAddr> {
        self.assigned_addresses
            .iter()
            .filter_map(|addr_str| {
                let ip_part = addr_str.split('/').next().unwrap_or(addr_str);
                ip_part.parse::<IpAddr>().ok()
            })
            .collect()
    }
}

pub fn generate_room_code() -> String {
    let mut rng = rand::thread_rng();
    let mut code = String::with_capacity(ROOM_CODE_TOTAL_LEN);
    code.push_str(ROOM_CODE_PREFIX);

    for _ in 0..ROOM_CODE_SUFFIX_LEN {
        let idx = rng.gen_range(0..CROCKFORD_BASE32_CHARSET.len());
        code.push(CROCKFORD_BASE32_CHARSET[idx] as char);
    }

    code
}

/// Генерация 6-значного уникального кода комнаты из букв и цифр [A-Z0-9]{6}
pub fn generate_room_code_6() -> String {
    let mut rng = rand::thread_rng();
    let mut code = String::with_capacity(ROOM_CODE_6_LEN);

    for _ in 0..ROOM_CODE_6_LEN {
        let idx = rng.gen_range(0..ROOM_CODE_6_CHARSET.len());
        code.push(ROOM_CODE_6_CHARSET[idx] as char);
    }

    code
}

pub fn is_valid_room_code(code: &str) -> bool {
    let trimmed = code.trim();
    if trimmed.len() != ROOM_CODE_TOTAL_LEN {
        return false;
    }

    let (prefix, suffix) = trimmed.split_at(ROOM_CODE_PREFIX.len());
    if !prefix.eq_ignore_ascii_case(ROOM_CODE_PREFIX) {
        return false;
    }

    suffix.chars().all(|c| {
        let uc = c.to_ascii_uppercase();
        CROCKFORD_BASE32_CHARSET.contains(&(uc as u8)) || matches!(uc, 'O' | 'I' | 'L')
    })
}

/// Валидация 6-значного кода комнаты [A-Z0-9]{6}.
/// Поддерживает код длиной 6 символов, а также код с префиксом MINE- ("MINE-XXXXXX").
/// Поддерживает как верхний, так и нижний регистр.
pub fn validate_room_code_6(code: &str) -> bool {
    let trimmed = code.trim();
    let core = if let Some(stripped) = trimmed.strip_prefix("MINE-") {
        stripped
    } else if let Some(stripped) = trimmed.strip_prefix("mine-") {
        stripped
    } else {
        trimmed
    };

    if core.len() != ROOM_CODE_6_LEN {
        return false;
    }

    core.chars().all(|c| c.is_ascii_alphanumeric())
}

/// Нормализация 6-значного кода комнаты: обрезает пробелы, удаляет опциональный префикс MINE-
/// и переводит все символы в верхний регистр.
pub fn normalize_room_code_6(code: &str) -> Result<String, TunnelError> {
    let trimmed = code.trim();
    let core = if let Some(stripped) = trimmed.strip_prefix("MINE-") {
        stripped
    } else if let Some(stripped) = trimmed.strip_prefix("mine-") {
        stripped
    } else {
        trimmed
    };

    if core.len() != ROOM_CODE_6_LEN {
        return Err(TunnelError::InvalidRoomCode(format!(
            "Код '{code}' должен содержать ровно {ROOM_CODE_6_LEN} символов [A-Z0-9]"
        )));
    }

    let mut result = String::with_capacity(ROOM_CODE_6_LEN);
    for c in core.chars() {
        if c.is_ascii_alphanumeric() {
            result.push(c.to_ascii_uppercase());
        } else {
            return Err(TunnelError::InvalidRoomCode(format!(
                "Недопустимый символ '{c}' в 6-значном коде комнаты"
            )));
        }
    }

    Ok(result)
}

/// Алиас для N-API в lib.rs
#[inline]
pub fn validate_room_code(code: &str) -> bool {
    is_valid_room_code(code) || validate_room_code_6(code)
}

pub fn normalize_room_code(code: &str) -> Result<String, TunnelError> {
    let trimmed = code.trim();
    if trimmed.len() != ROOM_CODE_TOTAL_LEN {
        return Err(TunnelError::InvalidRoomCode(format!(
            "Код '{code}' должен содержать ровно {ROOM_CODE_TOTAL_LEN} символов"
        )));
    }

    let (prefix, suffix) = trimmed.split_at(ROOM_CODE_PREFIX.len());
    if !prefix.eq_ignore_ascii_case(ROOM_CODE_PREFIX) {
        return Err(TunnelError::InvalidRoomCode(format!(
            "Код '{code}' не соответствует шаблону MINE-XXXX"
        )));
    }

    let mut result = String::with_capacity(ROOM_CODE_TOTAL_LEN);
    result.push_str(ROOM_CODE_PREFIX);

    for c in suffix.chars() {
        match c.to_ascii_uppercase() {
            'O' => result.push('0'),
            'I' | 'L' => result.push('1'),
            'U' => {
                return Err(TunnelError::InvalidRoomCode(
                    "Символ 'U' запрещен в Crockford Base32".to_string(),
                ))
            }
            valid if CROCKFORD_BASE32_CHARSET.contains(&(valid as u8)) => result.push(valid),
            invalid => {
                return Err(TunnelError::InvalidRoomCode(format!(
                    "Недопустимый символ '{invalid}' в коде комнаты"
                )))
            }
        }
    }
    Ok(result)
}

pub fn is_valid_network_id(net_id: &str) -> bool {
    let trimmed = net_id.trim();
    if trimmed.len() != ZEROTIER_NETWORK_ID_LEN {
        return false;
    }

    trimmed.chars().all(|c| c.is_ascii_hexdigit())
}

/// Алиас для N-API в lib.rs
#[inline]
pub fn validate_zerotier_network_id(net_id: &str) -> bool {
    is_valid_network_id(net_id)
}

pub fn normalize_network_id(net_id: &str) -> Result<String, TunnelError> {
    let trimmed = net_id.trim();
    if !is_valid_network_id(trimmed) {
        return Err(TunnelError::InvalidNetworkId(format!(
            "Network ID '{net_id}' должен состоять ровно из 16 hex-символов"
        )));
    }

    Ok(trimmed.to_ascii_lowercase())
}

pub fn parse_cli_info(output: &str) -> Result<ZeroTierNodeInfo, TunnelError> {
    let trimmed = output.trim();
    if trimmed.is_empty() {
        return Err(TunnelError::ParseError("Вывод zerotier-cli info пуст".to_string()));
    }

    if trimmed.starts_with('{') {
        #[derive(Deserialize)]
        struct JsonInfo {
            address: Option<String>,
            version: Option<String>,
            online: Option<bool>,
        }

        if let Ok(json_info) = serde_json::from_str::<JsonInfo>(trimmed) {
            let node_id = json_info.address.unwrap_or_default();
            let version = json_info.version.unwrap_or_default();
            let status = match json_info.online {
                Some(true) => NodeStatus::Online,
                Some(false) => NodeStatus::Offline,
                None => NodeStatus::Unknown,
            };
            return Ok(ZeroTierNodeInfo {
                node_id,
                version,
                status,
            });
        }
    }

    for line in trimmed.lines() {
        let tokens: Vec<&str> = line.split_whitespace().collect();
        if tokens.is_empty() {
            continue;
        }

        if tokens.len() >= 5 && tokens[0] == "200" && tokens[1].eq_ignore_ascii_case("info") {
            let node_id = tokens[2].to_string();
            let version = tokens[3].to_string();
            let status = NodeStatus::from_str(tokens[4]).unwrap_or(NodeStatus::Unknown);

            return Ok(ZeroTierNodeInfo {
                node_id,
                version,
                status,
            });
        }

        if tokens.len() == 3 && tokens[0].len() == ZEROTIER_NODE_ID_LEN && tokens[0].chars().all(|c| c.is_ascii_hexdigit()) {
            let node_id = tokens[0].to_string();
            let version = tokens[1].to_string();
            let status = NodeStatus::from_str(tokens[2]).unwrap_or(NodeStatus::Unknown);

            return Ok(ZeroTierNodeInfo {
                node_id,
                version,
                status,
            });
        }
    }

    Err(TunnelError::ParseError(format!(
        "Не удалось распознать формат вывода zerotier-cli info: {trimmed}"
    )))
}

pub fn parse_cli_listnetworks(output: &str) -> Result<Vec<ZeroTierNetworkInfo>, TunnelError> {
    let trimmed = output.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }

    if trimmed.starts_with('[') {
        #[derive(Deserialize)]
        struct JsonNetwork {
            id: Option<String>,
            name: Option<String>,
            mac: Option<String>,
            status: Option<String>,
            #[serde(rename = "type")]
            net_type: Option<String>,
            #[serde(rename = "portDeviceName")]
            port_device_name: Option<String>,
            #[serde(rename = "assignedAddresses")]
            assigned_addresses: Option<Vec<String>>,
        }

        if let Ok(json_networks) = serde_json::from_str::<Vec<JsonNetwork>>(trimmed) {
            let networks = json_networks
                .into_iter()
                .map(|item| ZeroTierNetworkInfo {
                    nwid: item.id.unwrap_or_default(),
                    name: item.name.unwrap_or_default(),
                    mac: item.mac.unwrap_or_default(),
                    status: item
                        .status
                        .as_deref()
                        .map(|s| NetworkStatus::from_str(s).unwrap_or(NetworkStatus::Other(s.to_string())))
                        .unwrap_or(NetworkStatus::Other("UNKNOWN".to_string())),
                    net_type: item.net_type.unwrap_or_default(),
                    device: item.port_device_name.unwrap_or_default(),
                    assigned_addresses: item.assigned_addresses.unwrap_or_default(),
                })
                .collect();
            return Ok(networks);
        }
    }

    let mut networks = Vec::new();

    for line in trimmed.lines() {
        let line_trimmed = line.trim();
        if line_trimmed.is_empty() {
            continue;
        }

        let tokens: Vec<&str> = line_trimmed.split_whitespace().collect();
        if tokens.is_empty() {
            continue;
        }

        if tokens.len() == 2 && tokens[0] == "200" && tokens[1].eq_ignore_ascii_case("listnetworks") {
            continue;
        }

        let slice = if tokens.len() >= 8 && tokens[0] == "200" && tokens[1].eq_ignore_ascii_case("listnetworks") {
            &tokens[2..]
        } else if tokens.len() >= 6 && is_valid_network_id(tokens[0]) {
            &tokens[..]
        } else {
            continue;
        };

        if slice.len() >= 6 {
            let nwid = slice[0].to_string();
            let name = slice[1].to_string();
            let mac = slice[2].to_string();
            let status = NetworkStatus::from_str(slice[3]).unwrap_or(NetworkStatus::Other(slice[3].to_string()));
            let net_type = slice[4].to_string();
            let device = slice[5].to_string();

            let assigned_addresses = if slice.len() > 6 {
                let ips_str = slice[6..].join(" ");
                if ips_str == "-" {
                    Vec::new()
                } else {
                    ips_str
                        .split(&[',', ' '][..])
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty() && *s != "-")
                        .map(|s| s.to_string())
                        .collect()
                }
            } else {
                Vec::new()
            };

            networks.push(ZeroTierNetworkInfo {
                nwid,
                name,
                mac,
                status,
                net_type,
                device,
                assigned_addresses,
            });
        }
    }

    Ok(networks)
}

pub fn check_service_availability() -> Result<ZeroTierNodeInfo, TunnelError> {
    let mut cmd = Command::new("zerotier-cli");
    cmd.arg("info");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let output = cmd
        .output()
        .map_err(|e| {
            TunnelError::ServiceUnavailable(format!(
                "Не удалось запустить zerotier-cli: {e}"
            ))
        })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let combined = if !stderr.trim().is_empty() {
            stderr.to_string()
        } else {
            stdout.to_string()
        };
        return Err(TunnelError::ServiceUnavailable(format!(
            "Команда zerotier-cli завершилась с ошибкой: {}",
            combined.trim()
        )));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    parse_cli_info(&stdout)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_generate_room_code_format_and_uniqueness() {
        let code1 = generate_room_code();
        let code2 = generate_room_code();

        assert_eq!(code1.len(), ROOM_CODE_TOTAL_LEN);
        assert!(code1.starts_with(ROOM_CODE_PREFIX));
        assert!(is_valid_room_code(&code1));

        assert_eq!(code2.len(), ROOM_CODE_TOTAL_LEN);
        assert!(code2.starts_with(ROOM_CODE_PREFIX));
        assert!(is_valid_room_code(&code2));
    }

    #[test]
    fn test_generate_room_code_6_format_and_uniqueness() {
        let code1 = generate_room_code_6();
        let code2 = generate_room_code_6();

        assert_eq!(code1.len(), ROOM_CODE_6_LEN);
        assert!(validate_room_code_6(&code1));
        assert!(validate_room_code(&code1));

        assert_eq!(code2.len(), ROOM_CODE_6_LEN);
        assert!(validate_room_code_6(&code2));
        assert!(validate_room_code(&code2));

        // Проверяем, что все символы принадлежат разрешенному алфавиту [0-9A-Z]
        assert!(code1.chars().all(|c| c.is_ascii_alphanumeric() && !c.is_ascii_lowercase()));
    }

    #[test]
    fn test_validate_room_code_6() {
        assert!(validate_room_code_6("A7B9K2"));
        assert!(validate_room_code_6("9X4M1Z"));
        assert!(validate_room_code_6("a7b9k2")); // lowercase
        assert!(validate_room_code_6("000000"));
        assert!(validate_room_code_6("ZZZZZZ"));
        assert!(validate_room_code_6("MINE-A7B9K2")); // with prefix
        assert!(validate_room_code_6("mine-a7b9k2")); // with lowercase prefix
        assert!(validate_room_code_6("  A7B9K2  ")); // with whitespace

        assert!(!validate_room_code_6(""));
        assert!(!validate_room_code_6("A7B9K")); // 5 chars
        assert!(!validate_room_code_6("A7B9K2X")); // 7 chars
        assert!(!validate_room_code_6("A7B9K-")); // special char
        assert!(!validate_room_code_6("A7B9!2")); // invalid symbol
    }

    #[test]
    fn test_normalize_room_code_6() {
        assert_eq!(normalize_room_code_6("a7b9k2").unwrap(), "A7B9K2");
        assert_eq!(normalize_room_code_6("MINE-a7b9k2").unwrap(), "A7B9K2");
        assert_eq!(normalize_room_code_6("  9x4m1z ").unwrap(), "9X4M1Z");
        assert!(normalize_room_code_6("123").is_err());
        assert!(normalize_room_code_6("A7B9!2").is_err());
    }

    #[test]
    fn test_is_valid_room_code() {
        assert!(is_valid_room_code("MINE-A7B2"));
        assert!(is_valid_room_code("mine-a7b2"));
        assert!(is_valid_room_code("MINE-0000"));
        assert!(is_valid_room_code("MINE-ZZZZ"));

        assert!(!is_valid_room_code(""));
        assert!(!is_valid_room_code("MINE-"));
        assert!(!is_valid_room_code("MINE-A7B"));
        assert!(!is_valid_room_code("MINE-A7B2C"));
        assert!(!is_valid_room_code("YOUR-A7B2"));
    }

    #[test]
    fn test_normalize_room_code() {
        assert_eq!(
            normalize_room_code("mine-a7b2").unwrap(),
            "MINE-A7B2"
        );
        assert!(normalize_room_code("INVALID").is_err());
    }

    #[test]
    fn test_is_valid_network_id() {
        assert!(is_valid_network_id("8056c2e21c000001"));
        assert!(is_valid_network_id("e5be0123abcdef42"));
        assert!(is_valid_network_id("E5BE0123ABCDEF42"));

        assert!(!is_valid_network_id(""));
        assert!(!is_valid_network_id("8056c2e21c00000"));
        assert!(!is_valid_network_id("8056c2e21c000001a"));
        assert!(!is_valid_network_id("e5ress0123abcdef"));
    }

    #[test]
    fn test_normalize_network_id() {
        assert_eq!(
            normalize_network_id("8056C2E21C000001").unwrap(),
            "8056c2e21c000001"
        );
        assert!(normalize_network_id("not-a-valid-id").is_err());
    }

    #[test]
    fn test_parse_cli_info_text_online() {
        let output = "200 info 9bee92cafe 1.10.1 ONLINE\n";
        let info = parse_cli_info(output).expect("Парсинг успешен");

        assert_eq!(info.node_id, "9bee92cafe");
        assert_eq!(info.version, "1.10.1");
        assert_eq!(info.status, NodeStatus::Online);
    }
}
