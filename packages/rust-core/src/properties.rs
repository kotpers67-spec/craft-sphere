//! Модуль для парсинга, модификации и сериализации файлов конфигурации
//! формата Java .properties (в частности `server.properties` Minecraft).
//!
//! Обеспечивает 100% сохранение комментариев, пустых строк, порядка следования
//! параметров, а также строгую типизацию ключевых полей сервера.

use std::collections::HashMap;
use std::fmt;
use std::str::FromStr;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PropertiesError {
    InvalidUnicodeEscape(String),
    IncompleteEscape(usize),
    InvalidNumber { key: String, value: String },
    InvalidBoolean { key: String, value: String },
}

impl fmt::Display for PropertiesError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidUnicodeEscape(seq) => write!(f, "Некорректная Unicode escape-последовательность: \\u{}", seq),
            Self::IncompleteEscape(pos) => write!(f, "Незавершенная escape-последовательность на позиции {}", pos),
            Self::InvalidNumber { key, value } => write!(f, "Не удалось преобразовать значение '{}' ключа '{}' в число", value, key),
            Self::InvalidBoolean { key, value } => write!(f, "Не удалось преобразовать значение '{}' ключа '{}' в булево значение", value, key),
        }
    }
}

impl std::error::Error for PropertiesError {}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PropertyEntry {
    Comment(String),
    Blank(String),
    Pair {
        key: String,
        value: String,
        delimiter: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct JavaProperties {
    pub entries: Vec<PropertyEntry>,
}

impl JavaProperties {
    pub fn new() -> Self {
        Self {
            entries: Vec::new(),
        }
    }

    pub fn parse(input: &str) -> Result<Self, PropertiesError> {
        let mut entries = Vec::new();
        let mut current_logical_line = String::new();
        let mut in_continuation = false;

        let raw_lines: Vec<&str> = input.split('\n').collect();

        let mut i = 0;
        while i < raw_lines.len() {
            let mut line = raw_lines[i];
            if line.ends_with('\r') {
                line = &line[..line.len() - 1];
            }

            if in_continuation {
                let trimmed_start = line.trim_start();
                current_logical_line.push_str(trimmed_start);
            } else {
                current_logical_line = line.to_string();
            }

            let is_comment = !in_continuation
                && (current_logical_line.trim_start().starts_with('#')
                    || current_logical_line.trim_start().starts_with('!'));

            if !is_comment {
                let backslash_count = current_logical_line
                    .chars()
                    .rev()
                    .take_while(|&c| c == '\\')
                    .count();

                if backslash_count % 2 == 1 {
                    current_logical_line.pop();
                    in_continuation = true;
                    i += 1;
                    continue;
                }
            }

            in_continuation = false;
            let logical_line = &current_logical_line;

            let trimmed_line = logical_line.trim_start();
            if trimmed_line.is_empty() {
                entries.push(PropertyEntry::Blank(logical_line.clone()));
            } else if trimmed_line.starts_with('#') || trimmed_line.starts_with('!') {
                entries.push(PropertyEntry::Comment(logical_line.clone()));
            } else {
                let (key, value, delimiter) = Self::parse_pair(logical_line)?;
                entries.push(PropertyEntry::Pair {
                    key,
                    value,
                    delimiter,
                });
            }

            current_logical_line.clear();
            i += 1;
        }

        if in_continuation && !current_logical_line.is_empty() {
            let trimmed_line = current_logical_line.trim_start();
            if trimmed_line.is_empty() {
                entries.push(PropertyEntry::Blank(current_logical_line));
            } else if trimmed_line.starts_with('#') || trimmed_line.starts_with('!') {
                entries.push(PropertyEntry::Comment(current_logical_line));
            } else {
                let (key, value, delimiter) = Self::parse_pair(&current_logical_line)?;
                entries.push(PropertyEntry::Pair {
                    key,
                    value,
                    delimiter,
                });
            }
        }

        Ok(Self { entries })
    }

    fn parse_pair(line: &str) -> Result<(String, String, String), PropertiesError> {
        let chars: Vec<char> = line.chars().collect();
        let len = chars.len();
        let mut idx = 0;

        while idx < len && (chars[idx] == ' ' || chars[idx] == '\t' || chars[idx] == '\x0C') {
            idx += 1;
        }

        let mut raw_key = String::new();
        let mut escaped = false;

        while idx < len {
            let c = chars[idx];
            if escaped {
                raw_key.push('\\');
                raw_key.push(c);
                escaped = false;
                idx += 1;
            } else if c == '\\' {
                escaped = true;
                idx += 1;
            } else if c == '=' || c == ':' || c == ' ' || c == '\t' || c == '\x0C' {
                break;
            } else {
                raw_key.push(c);
                idx += 1;
            }
        }

        let delimiter_start = idx;
        let mut has_sep_char = false;

        while idx < len {
            let c = chars[idx];
            if c == ' ' || c == '\t' || c == '\x0C' {
                idx += 1;
            } else if (c == '=' || c == ':') && !has_sep_char {
                has_sep_char = true;
                idx += 1;
            } else {
                break;
            }
        }

        let delimiter: String = if delimiter_start < idx {
            chars[delimiter_start..idx].iter().collect()
        } else {
            "=".to_string()
        };

        let raw_value: String = chars[idx..len].iter().collect();

        let decoded_key = Self::decode_escape(&raw_key)?;
        let decoded_value = Self::decode_escape(&raw_value)?;

        Ok((decoded_key, decoded_value, delimiter))
    }

    pub fn decode_escape(s: &str) -> Result<String, PropertiesError> {
        let mut result = String::with_capacity(s.len());
        let chars: Vec<char> = s.chars().collect();
        let len = chars.len();
        let mut i = 0;

        while i < len {
            if chars[i] == '\\' {
                if i + 1 >= len {
                    break;
                }
                i += 1;
                match chars[i] {
                    't' => result.push('\t'),
                    'r' => result.push('\r'),
                    'n' => result.push('\n'),
                    'f' => result.push('\x0C'),
                    '\\' => result.push('\\'),
                    ':' => result.push(':'),
                    '=' => result.push('='),
                    '#' => result.push('#'),
                    '!' => result.push('!'),
                    'u' => {
                        if i + 4 >= len {
                            return Err(PropertiesError::IncompleteEscape(i));
                        }
                        let hex_str: String = chars[i + 1..=i + 4].iter().collect();
                        let code = u32::from_str_radix(&hex_str, 16)
                            .map_err(|_| PropertiesError::InvalidUnicodeEscape(hex_str))?;
                        // Поддержка UTF-16 суррогатных пар (\uD83D\uDE00)
                        if (0xD800..=0xDBFF).contains(&code) {
                            if i + 10 >= len || chars[i + 5] != '\\' || chars[i + 6] != 'u' {
                                return Err(PropertiesError::InvalidUnicodeEscape(format!("{:04X}", code)));
                            }
                            let low_hex: String = chars[i + 7..=i + 10].iter().collect();
                            let low = u32::from_str_radix(&low_hex, 16)
                                .map_err(|_| PropertiesError::InvalidUnicodeEscape(low_hex))?;
                            if !(0xDC00..=0xDFFF).contains(&low) {
                                return Err(PropertiesError::InvalidUnicodeEscape(format!(
                                    "{:04X}\\u{:04X}",
                                    code, low
                                )));
                            }
                            let combined = 0x10000 + (((code - 0xD800) << 10) | (low - 0xDC00));
                            let ch = char::from_u32(combined).ok_or_else(|| {
                                PropertiesError::InvalidUnicodeEscape(format!("{:06X}", combined))
                            })?;
                            result.push(ch);
                            i += 10;
                        } else {
                            let ch = char::from_u32(code)
                                .ok_or_else(|| PropertiesError::InvalidUnicodeEscape(format!("{:04X}", code)))?;
                            result.push(ch);
                            i += 4;
                        }
                    }
                    other => result.push(other),
                }
            } else {
                result.push(chars[i]);
            }
            i += 1;
        }

        Ok(result)
    }

    pub fn escape_key(s: &str) -> String {
        let mut out = String::with_capacity(s.len());
        for (i, c) in s.chars().enumerate() {
            match c {
                '\\' => out.push_str("\\\\"),
                '=' => out.push_str("\\="),
                ':' => out.push_str("\\:"),
                ' ' => out.push_str("\\ "),
                '\t' => out.push_str("\\t"),
                '\r' => out.push_str("\\r"),
                '\n' => out.push_str("\\n"),
                '#' if i == 0 => out.push_str("\\#"),
                '!' if i == 0 => out.push_str("\\!"),
                _ => out.push(c),
            }
        }
        out
    }

    pub fn escape_value(s: &str) -> String {
        let mut out = String::with_capacity(s.len());
        for (i, c) in s.chars().enumerate() {
            match c {
                '\\' => out.push_str("\\\\"),
                '\t' => out.push_str("\\t"),
                '\r' => out.push_str("\\r"),
                '\n' => out.push_str("\\n"),
                ' ' if i == 0 => out.push_str("\\ "),
                _ => out.push(c),
            }
        }
        out
    }

    pub fn get(&self, key: &str) -> Option<&str> {
        for entry in &self.entries {
            if let PropertyEntry::Pair { key: k, value: v, .. } = entry {
                if k == key {
                    return Some(v.as_str());
                }
            }
        }
        None
    }

    pub fn set(&mut self, key: &str, value: &str) {
        for entry in &mut self.entries {
            if let PropertyEntry::Pair { key: k, value: v, .. } = entry {
                if k == key {
                    *v = value.to_string();
                    return;
                }
            }
        }

        self.entries.push(PropertyEntry::Pair {
            key: key.to_string(),
            value: value.to_string(),
            delimiter: "=".to_string(),
        });
    }

    pub fn remove(&mut self, key: &str) -> Option<String> {
        let mut found_idx = None;
        for (i, entry) in self.entries.iter().enumerate() {
            if let PropertyEntry::Pair { key: k, .. } = entry {
                if k == key {
                    found_idx = Some(i);
                    break;
                }
            }
        }

        if let Some(idx) = found_idx {
            if let PropertyEntry::Pair { value, .. } = self.entries.remove(idx) {
                return Some(value);
            }
        }
        None
    }

    pub fn iter(&self) -> impl Iterator<Item = (&str, &str)> {
        self.entries.iter().filter_map(|entry| match entry {
            PropertyEntry::Pair { key, value, .. } => Some((key.as_str(), value.as_str())),
            _ => None,
        })
    }

    pub fn to_map(&self) -> HashMap<String, String> {
        self.iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    pub fn serialize(&self) -> String {
        let mut out = String::new();
        for (idx, entry) in self.entries.iter().enumerate() {
            match entry {
                PropertyEntry::Comment(comment) => {
                    out.push_str(comment);
                }
                PropertyEntry::Blank(blank) => {
                    out.push_str(blank);
                }
                PropertyEntry::Pair { key, value, delimiter } => {
                    out.push_str(&Self::escape_key(key));
                    let delim = if delimiter.trim().is_empty() && !delimiter.contains('=') && !delimiter.contains(':') {
                        "="
                    } else {
                        delimiter.as_str()
                    };
                    out.push_str(delim);
                    out.push_str(&Self::escape_value(value));
                }
            }
            if idx + 1 < self.entries.len() {
                out.push('\n');
            }
        }
        out
    }
}

impl FromStr for JavaProperties {
    type Err = PropertiesError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Self::parse(s)
    }
}

impl fmt::Display for JavaProperties {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.serialize())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MinecraftProperties {
    pub server_port: u16,
    pub motd: String,
    pub max_players: u32,
    pub online_mode: bool,
    pub pvp: bool,
    pub difficulty: String,
    pub gamemode: String,
    pub enable_rcon: bool,
    pub rcon_port: u16,
    pub rcon_password: String,
    pub level_name: String,
    properties: JavaProperties,
}

impl Default for MinecraftProperties {
    fn default() -> Self {
        let mut props = JavaProperties::new();
        props.entries.push(PropertyEntry::Comment("# Minecraft server properties".to_string()));

        let mut instance = Self {
            server_port: 25565,
            motd: "A Minecraft Server".to_string(),
            max_players: 20,
            online_mode: true,
            pvp: true,
            difficulty: "easy".to_string(),
            gamemode: "survival".to_string(),
            enable_rcon: false,
            rcon_port: 25575,
            rcon_password: String::new(),
            level_name: "world".to_string(),
            properties: props,
        };

        instance.sync_fields_to_properties();
        instance
    }
}

impl MinecraftProperties {
    pub fn parse(input: &str) -> Result<Self, PropertiesError> {
        let properties = JavaProperties::parse(input)?;
        let mut instance = Self {
            server_port: 25565,
            motd: "A Minecraft Server".to_string(),
            max_players: 20,
            online_mode: true,
            pvp: true,
            difficulty: "easy".to_string(),
            gamemode: "survival".to_string(),
            enable_rcon: false,
            rcon_port: 25575,
            rcon_password: String::new(),
            level_name: "world".to_string(),
            properties,
        };

        instance.sync_properties_to_fields()?;
        Ok(instance)
    }

    fn sync_properties_to_fields(&mut self) -> Result<(), PropertiesError> {
        if let Some(val) = self.get_canonical(&["server-port", "server_port"]) {
            if !val.trim().is_empty() {
                self.server_port = val.trim().parse::<u16>().map_err(|_| PropertiesError::InvalidNumber {
                    key: "server-port".to_string(),
                    value: val.to_string(),
                })?;
            }
        }

        if let Some(val) = self.get_canonical(&["motd"]) {
            self.motd = val.to_string();
        }

        if let Some(val) = self.get_canonical(&["max-players", "max_players"]) {
            if !val.trim().is_empty() {
                self.max_players = val.trim().parse::<u32>().map_err(|_| PropertiesError::InvalidNumber {
                    key: "max-players".to_string(),
                    value: val.to_string(),
                })?;
            }
        }

        if let Some(val) = self.get_canonical(&["online-mode", "online_mode"]) {
            if !val.trim().is_empty() {
                self.online_mode = Self::parse_bool("online-mode", val)?;
            }
        }

        if let Some(val) = self.get_canonical(&["pvp"]) {
            if !val.trim().is_empty() {
                self.pvp = Self::parse_bool("pvp", val)?;
            }
        }

        if let Some(val) = self.get_canonical(&["difficulty"]) {
            self.difficulty = val.to_string();
        }

        if let Some(val) = self.get_canonical(&["gamemode"]) {
            self.gamemode = val.to_string();
        }

        if let Some(val) = self.get_canonical(&["enable-rcon", "enable_rcon"]) {
            if !val.trim().is_empty() {
                self.enable_rcon = Self::parse_bool("enable-rcon", val)?;
            }
        }

        if let Some(val) = self.get_canonical(&["rcon.port", "rcon-port", "rcon_port"]) {
            if !val.trim().is_empty() {
                self.rcon_port = val.trim().parse::<u16>().map_err(|_| PropertiesError::InvalidNumber {
                    key: "rcon.port".to_string(),
                    value: val.to_string(),
                })?;
            }
        }

        if let Some(val) = self.get_canonical(&["rcon.password", "rcon-password", "rcon_password"]) {
            self.rcon_password = val.to_string();
        }

        if let Some(val) = self.get_canonical(&["level-name", "level_name"]) {
            self.level_name = val.to_string();
        }

        Ok(())
    }

    pub fn sync_fields_to_properties(&mut self) {
        self.properties.set("server-port", &self.server_port.to_string());
        self.properties.set("motd", &self.motd);
        self.properties.set("max-players", &self.max_players.to_string());
        self.properties.set("online-mode", &self.online_mode.to_string());
        self.properties.set("pvp", &self.pvp.to_string());
        self.properties.set("difficulty", &self.difficulty);
        self.properties.set("gamemode", &self.gamemode);
        self.properties.set("enable-rcon", &self.enable_rcon.to_string());
        self.properties.set("rcon.port", &self.rcon_port.to_string());
        self.properties.set("rcon.password", &self.rcon_password);
        self.properties.set("level-name", &self.level_name);
    }

    fn get_canonical<'a>(&'a self, keys: &[&str]) -> Option<&'a str> {
        for key in keys {
            if let Some(val) = self.properties.get(key) {
                return Some(val);
            }
        }
        None
    }

    fn parse_bool(key: &str, val: &str) -> Result<bool, PropertiesError> {
        match val.trim().to_lowercase().as_str() {
            "true" | "yes" | "1" | "on" => Ok(true),
            "false" | "no" | "0" | "off" => Ok(false),
            _ => Err(PropertiesError::InvalidBoolean {
                key: key.to_string(),
                value: val.to_string(),
            }),
        }
    }

    pub fn get(&self, key: &str) -> Option<&str> {
        self.properties.get(key)
    }

    pub fn set(&mut self, key: &str, value: &str) {
        self.properties.set(key, value);

        match key {
            "server-port" | "server_port" => {
                if let Ok(port) = value.parse::<u16>() {
                    self.server_port = port;
                }
            }
            "motd" => {
                self.motd = value.to_string();
            }
            "max-players" | "max_players" => {
                if let Ok(mp) = value.parse::<u32>() {
                    self.max_players = mp;
                }
            }
            "online-mode" | "online_mode" => {
                if let Ok(b) = Self::parse_bool(key, value) {
                    self.online_mode = b;
                }
            }
            "pvp" => {
                if let Ok(b) = Self::parse_bool(key, value) {
                    self.pvp = b;
                }
            }
            "difficulty" => {
                self.difficulty = value.to_string();
            }
            "gamemode" => {
                self.gamemode = value.to_string();
            }
            "enable-rcon" | "enable_rcon" => {
                if let Ok(b) = Self::parse_bool(key, value) {
                    self.enable_rcon = b;
                }
            }
            "rcon.port" | "rcon-port" | "rcon_port" => {
                if let Ok(port) = value.parse::<u16>() {
                    self.rcon_port = port;
                }
            }
            "rcon.password" | "rcon-password" | "rcon_password" => {
                self.rcon_password = value.to_string();
            }
            "level-name" | "level_name" => {
                self.level_name = value.to_string();
            }
            _ => {}
        }
    }

    pub fn remove(&mut self, key: &str) -> Option<String> {
        self.properties.remove(key)
    }

    pub fn raw(&self) -> &JavaProperties {
        &self.properties
    }

    pub fn raw_mut(&mut self) -> &mut JavaProperties {
        &mut self.properties
    }

    pub fn serialize(&mut self) -> String {
        self.sync_fields_to_properties();
        self.properties.serialize()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE_PROPERTIES: &str = r#"# Minecraft server properties
# Mon Nov 23 18:00:00 UTC 2026
server-port=25565
motd=A \u00A7cMinecraft\u00A7r Server

# Gameplay settings
difficulty=hard
pvp=true
online-mode=false
max-players=50

# Custom comment
custom-setting = hello world
multiline-val=First line \
              Second line
"#;

    #[test]
    fn test_parse_and_preserve_comments_and_order() {
        let props = JavaProperties::parse(SAMPLE_PROPERTIES).unwrap();
        assert_eq!(props.get("server-port"), Some("25565"));
        assert_eq!(props.get("difficulty"), Some("hard"));
        assert_eq!(props.get("custom-setting"), Some("hello world"));

        let serialized = props.serialize();
        assert!(serialized.contains("# Minecraft server properties"));
        assert!(serialized.contains("# Gameplay settings"));
        assert!(serialized.contains("custom-setting = hello world"));
    }

    #[test]
    fn test_unicode_decoding() {
        let input = "motd=\\u041F\\u0440\\u0438\\u0432\\u0435\\u0442 \\u00A7aWorld";
        let props = JavaProperties::parse(input).unwrap();
        assert_eq!(props.get("motd"), Some("Привет §aWorld"));
    }

    #[test]
    fn test_unicode_invalid_escape() {
        let input = "key=\\u12";
        assert!(matches!(
            JavaProperties::parse(input),
            Err(PropertiesError::IncompleteEscape(_))
        ));

        let input_bad_hex = "key=\\u00ZZ";
        assert!(matches!(
            JavaProperties::parse(input_bad_hex),
            Err(PropertiesError::InvalidUnicodeEscape(_))
        ));
    }

    #[test]
    fn test_multiline_continuation() {
        let input = "description=Line 1 \\\n            Line 2 \\\n            Line 3";
        let props = JavaProperties::parse(input).unwrap();
        assert_eq!(props.get("description"), Some("Line 1 Line 2 Line 3"));
    }

    #[test]
    fn test_strict_minecraft_properties() {
        let mut mc = MinecraftProperties::parse(SAMPLE_PROPERTIES).unwrap();
        assert_eq!(mc.server_port, 25565);
        assert_eq!(mc.max_players, 50);
        assert!(!mc.online_mode);
        assert!(mc.pvp);
        assert_eq!(mc.difficulty, "hard");
        assert_eq!(mc.motd, "A §cMinecraft§r Server");

        mc.server_port = 25577;
        mc.pvp = false;
        let serialized = mc.serialize();

        assert!(serialized.contains("server-port=25577"));
        assert!(serialized.contains("pvp=false"));
        assert!(serialized.contains("# Gameplay settings"));
    }

    #[test]
    fn test_typing_errors() {
        let invalid_port = "server-port=not_a_port";
        assert!(matches!(
            MinecraftProperties::parse(invalid_port),
            Err(PropertiesError::InvalidNumber { .. })
        ));

        let invalid_bool = "online-mode=maybe";
        assert!(matches!(
            MinecraftProperties::parse(invalid_bool),
            Err(PropertiesError::InvalidBoolean { .. })
        ));
    }
}
