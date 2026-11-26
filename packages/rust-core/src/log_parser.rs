use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};

/// Уровень логирования Minecraft сервера.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum LogLevel {
    Trace,
    Debug,
    Info,
    Warn,
    Error,
    Fatal,
    Unknown,
}

impl LogLevel {
    pub fn from_str_loose(s: &str) -> Self {
        match s.to_uppercase().trim() {
            "TRACE" => LogLevel::Trace,
            "DEBUG" => LogLevel::Debug,
            "INFO" => LogLevel::Info,
            "WARN" | "WARNING" => LogLevel::Warn,
            "ERROR" | "ERR" => LogLevel::Error,
            "FATAL" | "CRITICAL" => LogLevel::Fatal,
            _ => LogLevel::Unknown,
        }
    }

    pub fn is_error(&self) -> bool {
        matches!(self, LogLevel::Error | LogLevel::Fatal)
    }
}

/// Статус соединения RCON клиента.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum RconStatus {
    Connected,
    Disconnected,
}

/// Распознанные игровые и системные события Minecraft сервера.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", content = "data")]
pub enum ServerEvent {
    PlayerJoin {
        player: String,
        ip: Option<String>,
        port: Option<u16>,
        entity_id: Option<i32>,
        coordinates: Option<(f64, f64, f64)>,
    },
    PlayerLeave {
        player: String,
        reason: Option<String>,
    },
    ServerStarted {
        elapsed_seconds: f64,
    },
    ServerStopping,
    CrashDetected {
        reason: String,
        stacktrace: Vec<String>,
    },
    RconConnection {
        ip: Option<String>,
        port: Option<u16>,
        status: RconStatus,
    },
    ChatMessage {
        player: String,
        message: String,
    },
    Generic {
        action: String,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LogEntry {
    pub timestamp: Option<String>,
    pub level: LogLevel,
    pub thread: Option<String>,
    pub logger: Option<String>,
    pub message: String,
    pub raw: String,
    pub event: Option<ServerEvent>,
}

static ANSI_REGEX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])").unwrap()
});

static LOG_HEADER_FULL_REGEX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^\[(?P<time>\d{2}:\d{2}:\d{2})\]\s+\[(?P<thread>[^/\]]+)/(?P<level>[A-Z]+)\](?:\s+\[(?P<logger>[^\]]+)\])?:\s*(?P<msg>.*)$").unwrap()
});

static LOG_HEADER_COMPACT_REGEX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^\[(?P<time>\d{2}:\d{2}:\d{2})\s+(?P<level>[A-Z]+)\]:\s*(?P<msg>.*)$").unwrap()
});

static LOG_HEADER_FABRIC_REGEX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^\[(?P<time>\d{2}:\d{2}:\d{2})\]\s+\[(?P<thread>[^/\]]+)/(?P<level>[A-Z]+)\]\s+\((?P<logger>[^)]+)\):\s*(?P<msg>.*)$").unwrap()
});

static LOG_HEADER_PLAIN_REGEX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^(?P<time>\d{2}:\d{2}:\d{2})\s+\[(?P<level>[A-Z]+)\]\s*(?P<msg>.*)$").unwrap()
});

static EVENT_DONE_REGEX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"Done \(([0-9.]+)s\)! For help, type "help""#).unwrap()
});

static EVENT_JOIN_DETAILED_REGEX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^([a-zA-Z0-9_]{1,16})(?:\[/([0-9a-fA-F.:]+):(\d+)\])? logged in with entity id (-?\d+) at \((?:\[[^\]]*\])?([0-9.-]+),\s*([0-9.-]+),\s*([0-9.-]+)\)").unwrap()
});

static EVENT_JOIN_SIMPLE_REGEX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^([a-zA-Z0-9_]{1,16}) joined the game$").unwrap()
});

static EVENT_LEAVE_LOST_REGEX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^([a-zA-Z0-9_]{1,16}) lost connection: (.*)$").unwrap()
});

static EVENT_LEAVE_SIMPLE_REGEX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^([a-zA-Z0-9_]{1,16}) left the game$").unwrap()
});

static EVENT_LEAVE_DISCONNECT_REGEX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^Disconnecting ([a-zA-Z0-9_]{1,16}): (.*)$").unwrap()
});

static EVENT_RCON_START_REGEX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^Thread RCON Client /([0-9a-fA-F.:]+?)(?::(\d+))? started").unwrap()
});

static EVENT_RCON_STOP_REGEX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^Thread RCON Client /([0-9a-fA-F.:]+?)(?::(\d+))? (?:shutting down|closed|disconnected)").unwrap()
});

static EVENT_CHAT_REGEX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^<([a-zA-Z0-9_]{1,16})>\s+(.*)$").unwrap()
});

#[derive(Debug, Default)]
pub struct LogParser {
    pending_crash: Option<(LogEntry, Vec<String>)>,
}

impl LogParser {
    pub fn new() -> Self {
        Self { pending_crash: None }
    }

    pub fn strip_ansi(raw: &str) -> String {
        ANSI_REGEX.replace_all(raw, "").to_string()
    }

    pub fn feed_line(&mut self, line: &str) -> Option<LogEntry> {
        let clean = Self::strip_ansi(line);
        let trimmed = clean.trim_end();

        if trimmed.is_empty() {
            return None;
        }

        if self.is_stacktrace_line(trimmed) {
            if let Some((_, ref mut trace)) = self.pending_crash {
                trace.push(trimmed.to_string());
                return None;
            }
        }

        let ready_crash = self.flush_pending_crash();
        let parsed_entry = Self::parse_single_line(&clean);

        if parsed_entry.level.is_error() || Self::is_crash_trigger(&parsed_entry.message) {
            self.pending_crash = Some((parsed_entry.clone(), Vec::new()));
            ready_crash
        } else if let Some(crash) = ready_crash {
            self.pending_crash = None;
            Some(crash)
        } else {
            Some(parsed_entry)
        }
    }

    pub fn flush_pending_crash(&mut self) -> Option<LogEntry> {
        if let Some((mut entry, trace)) = self.pending_crash.take() {
            if !trace.is_empty() || Self::is_crash_trigger(&entry.message) {
                entry.event = Some(ServerEvent::CrashDetected {
                    reason: entry.message.clone(),
                    stacktrace: trace,
                });
            }
            Some(entry)
        } else {
            None
        }
    }

    fn is_stacktrace_line(&self, line: &str) -> bool {
        if LOG_HEADER_FULL_REGEX.is_match(line) || LOG_HEADER_COMPACT_REGEX.is_match(line) {
            return false;
        }
        let trimmed = line.trim_start();
        trimmed.starts_with("at ")
            || trimmed.starts_with("Caused by:")
            || trimmed.starts_with("... ")
            || trimmed.contains("Exception")
            || trimmed.contains("Error:")
            || line.starts_with('\t')
    }

    fn is_crash_trigger(msg: &str) -> bool {
        msg.contains("Encountered an unexpected exception")
            || msg.contains("This crash report has been saved to:")
            || msg.contains("Crash report:")
            || msg.starts_with("Exception in thread ")
    }

    pub fn parse_single_line(raw_line: &str) -> LogEntry {
        let clean = Self::strip_ansi(raw_line);
        let trimmed = clean.trim_end();

        if let Some(caps) = LOG_HEADER_FULL_REGEX.captures(trimmed) {
            let timestamp = caps.name("time").map(|m| m.as_str().to_string());
            let thread = caps.name("thread").map(|m| m.as_str().to_string());
            let level = caps
                .name("level")
                .map(|m| LogLevel::from_str_loose(m.as_str()))
                .unwrap_or(LogLevel::Unknown);
            let logger = caps.name("logger").map(|m| m.as_str().to_string());
            let message = caps.name("msg").map(|m| m.as_str().to_string()).unwrap_or_default();

            let mut entry = LogEntry {
                timestamp,
                level,
                thread,
                logger,
                message: message.clone(),
                raw: clean.to_string(),
                event: None,
            };
            entry.event = Self::detect_event(&message);
            return entry;
        }

        if let Some(caps) = LOG_HEADER_FABRIC_REGEX.captures(trimmed) {
            let timestamp = caps.name("time").map(|m| m.as_str().to_string());
            let thread = caps.name("thread").map(|m| m.as_str().to_string());
            let level = caps
                .name("level")
                .map(|m| LogLevel::from_str_loose(m.as_str()))
                .unwrap_or(LogLevel::Unknown);
            let logger = caps.name("logger").map(|m| m.as_str().to_string());
            let message = caps.name("msg").map(|m| m.as_str().to_string()).unwrap_or_default();

            let mut entry = LogEntry {
                timestamp,
                level,
                thread,
                logger,
                message: message.clone(),
                raw: clean.to_string(),
                event: None,
            };
            entry.event = Self::detect_event(&message);
            return entry;
        }

        if let Some(caps) = LOG_HEADER_COMPACT_REGEX.captures(trimmed) {
            let timestamp = caps.name("time").map(|m| m.as_str().to_string());
            let level = caps
                .name("level")
                .map(|m| LogLevel::from_str_loose(m.as_str()))
                .unwrap_or(LogLevel::Unknown);
            let message = caps.name("msg").map(|m| m.as_str().to_string()).unwrap_or_default();

            let mut entry = LogEntry {
                timestamp,
                level,
                thread: None,
                logger: None,
                message: message.clone(),
                raw: clean.to_string(),
                event: None,
            };
            entry.event = Self::detect_event(&message);
            return entry;
        }

        if let Some(caps) = LOG_HEADER_PLAIN_REGEX.captures(trimmed) {
            let timestamp = caps.name("time").map(|m| m.as_str().to_string());
            let level = caps
                .name("level")
                .map(|m| LogLevel::from_str_loose(m.as_str()))
                .unwrap_or(LogLevel::Unknown);
            let message = caps.name("msg").map(|m| m.as_str().to_string()).unwrap_or_default();

            let mut entry = LogEntry {
                timestamp,
                level,
                thread: None,
                logger: None,
                message: message.clone(),
                raw: clean.to_string(),
                event: None,
            };
            entry.event = Self::detect_event(&message);
            return entry;
        }

        let fallback_level = if trimmed.to_lowercase().contains("error") || trimmed.to_lowercase().contains("exception") {
            LogLevel::Error
        } else if trimmed.to_lowercase().contains("warn") {
            LogLevel::Warn
        } else {
            LogLevel::Info
        };

        let mut entry = LogEntry {
            timestamp: None,
            level: fallback_level,
            thread: None,
            logger: None,
            message: trimmed.to_string(),
            raw: clean.to_string(),
            event: None,
        };
        entry.event = Self::detect_event(trimmed);
        entry
    }

    pub fn detect_event(message: &str) -> Option<ServerEvent> {
        let msg = message.trim();

        if let Some(caps) = EVENT_DONE_REGEX.captures(msg) {
            if let Some(sec_match) = caps.get(1) {
                if let Ok(sec) = sec_match.as_str().parse::<f64>() {
                    return Some(ServerEvent::ServerStarted { elapsed_seconds: sec });
                }
            }
        }

        if msg.eq_ignore_ascii_case("Stopping server")
            || msg.eq_ignore_ascii_case("Stopping the server")
            || msg.starts_with("Stopping server")
        {
            return Some(ServerEvent::ServerStopping);
        }

        if let Some(caps) = EVENT_JOIN_DETAILED_REGEX.captures(msg) {
            let player = caps.get(1).map(|m| m.as_str().to_string())?;
            let ip = caps.get(2).map(|m| m.as_str().to_string());
            let port = caps.get(3).and_then(|m| m.as_str().parse::<u16>().ok());
            let entity_id = caps.get(4).and_then(|m| m.as_str().parse::<i32>().ok());

            let coordinates = match (caps.get(5), caps.get(6), caps.get(7)) {
                (Some(x), Some(y), Some(z)) => {
                    if let (Ok(x_val), Ok(y_val), Ok(z_val)) = (
                        x.as_str().parse::<f64>(),
                        y.as_str().parse::<f64>(),
                        z.as_str().parse::<f64>(),
                    ) {
                        Some((x_val, y_val, z_val))
                    } else {
                        None
                    }
                }
                _ => None,
            };

            return Some(ServerEvent::PlayerJoin {
                player,
                ip,
                port,
                entity_id,
                coordinates,
            });
        }

        if let Some(caps) = EVENT_JOIN_SIMPLE_REGEX.captures(msg) {
            if let Some(player) = caps.get(1) {
                return Some(ServerEvent::PlayerJoin {
                    player: player.as_str().to_string(),
                    ip: None,
                    port: None,
                    entity_id: None,
                    coordinates: None,
                });
            }
        }

        if let Some(caps) = EVENT_LEAVE_LOST_REGEX.captures(msg) {
            let player = caps.get(1).map(|m| m.as_str().to_string())?;
            let reason = caps.get(2).map(|m| m.as_str().to_string());
            return Some(ServerEvent::PlayerLeave { player, reason });
        }

        if let Some(caps) = EVENT_LEAVE_DISCONNECT_REGEX.captures(msg) {
            let player = caps.get(1).map(|m| m.as_str().to_string())?;
            let reason = caps.get(2).map(|m| m.as_str().to_string());
            return Some(ServerEvent::PlayerLeave { player, reason });
        }

        if let Some(caps) = EVENT_LEAVE_SIMPLE_REGEX.captures(msg) {
            let player = caps.get(1).map(|m| m.as_str().to_string())?;
            return Some(ServerEvent::PlayerLeave {
                player,
                reason: None,
            });
        }

        if let Some(caps) = EVENT_RCON_START_REGEX.captures(msg) {
            let ip = caps.get(1).map(|m| m.as_str().to_string());
            let port = caps.get(2).and_then(|m| m.as_str().parse::<u16>().ok());
            return Some(ServerEvent::RconConnection {
                ip,
                port,
                status: RconStatus::Connected,
            });
        }

        if let Some(caps) = EVENT_RCON_STOP_REGEX.captures(msg) {
            let ip = caps.get(1).map(|m| m.as_str().to_string());
            let port = caps.get(2).and_then(|m| m.as_str().parse::<u16>().ok());
            return Some(ServerEvent::RconConnection {
                ip,
                port,
                status: RconStatus::Disconnected,
            });
        }

        if let Some(caps) = EVENT_CHAT_REGEX.captures(msg) {
            let player = caps.get(1).map(|m| m.as_str().to_string())?;
            let text = caps.get(2).map(|m| m.as_str().to_string())?;
            return Some(ServerEvent::ChatMessage {
                player,
                message: text,
            });
        }

        if Self::is_crash_trigger(msg) {
            return Some(ServerEvent::CrashDetected {
                reason: msg.to_string(),
                stacktrace: Vec::new(),
            });
        }

        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_strip_ansi() {
        let raw = "\x1B[32m[12:00:00] [Server thread/INFO]: Ready\x1B[0m";
        assert_eq!(LogParser::strip_ansi(raw), "[12:00:00] [Server thread/INFO]: Ready");
    }

    #[test]
    fn test_vanilla_done() {
        let line = "[14:20:15] [Server thread/INFO]: Done (2.415s)! For help, type \"help\"";
        let entry = LogParser::parse_single_line(line);
        assert_eq!(entry.timestamp.as_deref(), Some("14:20:15"));
        assert_eq!(entry.level, LogLevel::Info);
        assert_eq!(entry.event, Some(ServerEvent::ServerStarted { elapsed_seconds: 2.415 }));
    }

    #[test]
    fn test_fabric_header() {
        let line = "[10:15:30] [main/INFO] (fabric-loader): Loading 42 mods";
        let entry = LogParser::parse_single_line(line);
        assert_eq!(entry.logger.as_deref(), Some("fabric-loader"));
        assert_eq!(entry.level, LogLevel::Info);
    }

    #[test]
    fn test_player_join_detailed() {
        let line = "[12:00:00] [Server thread/INFO]: Steve[/192.168.1.50:54321] logged in with entity id 10 at ([world]100.5, 64.0, -200.5)";
        let entry = LogParser::parse_single_line(line);
        match entry.event {
            Some(ServerEvent::PlayerJoin { player, ip, port, entity_id, coordinates }) => {
                assert_eq!(player, "Steve");
                assert_eq!(ip.as_deref(), Some("192.168.1.50"));
                assert_eq!(port, Some(54321));
                assert_eq!(entity_id, Some(10));
                assert_eq!(coordinates, Some((100.5, 64.0, -200.5)));
            }
            other => panic!("Ожидался PlayerJoin, получено: {:?}", other),
        }
    }

    #[test]
    fn test_player_leave() {
        let line = "[12:00:00] [Server thread/INFO]: Steve lost connection: Timed out";
        let entry = LogParser::parse_single_line(line);
        assert_eq!(entry.event, Some(ServerEvent::PlayerLeave {
            player: "Steve".to_string(),
            reason: Some("Timed out".to_string()),
        }));
    }

    #[test]
    fn test_rcon_connection() {
        let line = "[12:00:00] [RCON Listener/INFO]: Thread RCON Client /127.0.0.1:49152 started";
        let entry = LogParser::parse_single_line(line);
        assert_eq!(entry.event, Some(ServerEvent::RconConnection {
            ip: Some("127.0.0.1".to_string()),
            port: Some(49152),
            status: RconStatus::Connected,
        }));
    }
}
