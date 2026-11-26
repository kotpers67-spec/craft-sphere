use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use uuid::Uuid;

/// Стандартное имя файла профиля сервера
pub const PROFILE_FILE_NAME: &str = "craftsphere-server.json";

/// Ошибки управления профилем сервера
#[derive(Debug, Error)]
pub enum ProfileError {
    #[error("I/O error: {0}")]
    Io(#[from] io::Error),

    #[error("JSON serialization/deserialization error: {0}")]
    Json(#[from] serde_json::Error),

    #[error("Profile validation failed: {0}")]
    Validation(String),

    #[error("Atomic write failed: could not rename temp file to target path")]
    AtomicRenameFailed,
}

fn default_port() -> u16 {
    25565
}

fn default_ram_min() -> u32 {
    1024
}

fn default_ram_max() -> u32 {
    2048
}

fn default_autostart() -> bool {
    false
}

fn default_jvm_flags() -> Vec<String> {
    Vec::new()
}

fn current_iso8601() -> String {
    Utc::now().to_rfc3339()
}

/// Модель конфигурации профиля сервера Minecraft
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ServerProfile {
    /// Уникальный идентификатор профиля (UUID v4)
    pub id: String,

    /// Отображаемое имя сервера
    pub name: String,

    /// Ядро сервера (например: Paper, Purpur, Fabric, Forge, Vanilla)
    pub core: String,

    /// Версия Minecraft (например: 1.20.4)
    pub version: String,

    /// Путь к каталогу установки сервера
    pub path: PathBuf,

    /// Сетевой порт сервера (по умолчанию: 25565)
    #[serde(default = "default_port")]
    pub port: u16,

    /// Пользовательский путь к бинарному файлу Java (опционально)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub java_path: Option<PathBuf>,

    /// Аргументы командной строки JVM
    #[serde(default = "default_jvm_flags")]
    pub jvm_flags: Vec<String>,

    /// Минимальный объем оперативной памяти в МБ (-Xms)
    #[serde(default = "default_ram_min")]
    pub ram_min_mb: u32,

    /// Максимальный объем оперативной памяти в МБ (-Xmx)
    #[serde(default = "default_ram_max")]
    pub ram_max_mb: u32,

    /// Флаг автозапуска при старте лаунчера/демона
    #[serde(default = "default_autostart")]
    pub autostart: bool,

    /// Дата и время создания профиля в формате ISO 8601 (RFC 3339)
    #[serde(default = "current_iso8601")]
    pub created_at: String,

    /// Дата и время последнего обновления в формате ISO 8601 (RFC 3339)
    #[serde(default = "current_iso8601")]
    pub updated_at: String,
}

impl ServerProfile {
    pub fn new(
        name: impl Into<String>,
        core: impl Into<String>,
        version: impl Into<String>,
        path: impl Into<PathBuf>,
    ) -> Self {
        let now = current_iso8601();
        Self {
            id: Uuid::new_v4().to_string(),
            name: name.into(),
            core: core.into(),
            version: version.into(),
            path: path.into(),
            port: default_port(),
            java_path: None,
            jvm_flags: default_jvm_flags(),
            ram_min_mb: default_ram_min(),
            ram_max_mb: default_ram_max(),
            autostart: default_autostart(),
            created_at: now.clone(),
            updated_at: now,
        }
    }

    pub fn validate(&self) -> Result<(), ProfileError> {
        if self.id.trim().is_empty() {
            return Err(ProfileError::Validation("id cannot be empty".to_string()));
        }
        if self.name.trim().is_empty() {
            return Err(ProfileError::Validation("name cannot be empty".to_string()));
        }
        if self.core.trim().is_empty() {
            return Err(ProfileError::Validation("core cannot be empty".to_string()));
        }
        if self.version.trim().is_empty() {
            return Err(ProfileError::Validation("version cannot be empty".to_string()));
        }
        if self.path.as_os_str().is_empty() {
            return Err(ProfileError::Validation("path cannot be empty".to_string()));
        }
        if let Some(ref jp) = self.java_path {
            if jp.as_os_str().is_empty() {
                return Err(ProfileError::Validation("java_path cannot be empty when specified".to_string()));
            }
        }
        if chrono::DateTime::parse_from_rfc3339(&self.created_at).is_err() {
            return Err(ProfileError::Validation("created_at must be a valid ISO 8601 / RFC 3339 date".to_string()));
        }
        if chrono::DateTime::parse_from_rfc3339(&self.updated_at).is_err() {
            return Err(ProfileError::Validation("updated_at must be a valid ISO 8601 / RFC 3339 date".to_string()));
        }
        if self.port == 0 {
            return Err(ProfileError::Validation(
                "port must be between 1 and 65535".to_string(),
            ));
        }
        if self.ram_max_mb == 0 {
            return Err(ProfileError::Validation(
                "ram_max_mb must be greater than 0".to_string(),
            ));
        }
        if self.ram_min_mb > self.ram_max_mb {
            return Err(ProfileError::Validation(format!(
                "ram_min_mb ({}) cannot be greater than ram_max_mb ({})",
                self.ram_min_mb, self.ram_max_mb
            )));
        }

        Ok(())
    }

    pub fn set_autostart(&mut self, autostart: bool) {
        self.autostart = autostart;
        self.touch();
    }

    pub fn touch(&mut self) {
        self.updated_at = current_iso8601();
    }

    pub fn load_from_file(file_path: &Path) -> Result<Self, ProfileError> {
        let content = fs::read_to_string(file_path)?;
        let profile: Self = serde_json::from_str(&content)?;
        profile.validate()?;
        Ok(profile)
    }

    pub fn load_from_dir(dir_path: &Path) -> Result<Self, ProfileError> {
        let file_path = dir_path.join(PROFILE_FILE_NAME);
        Self::load_from_file(&file_path)
    }

    pub fn save_to_file(&mut self, target_path: &Path) -> Result<(), ProfileError> {
        self.validate()?;
        self.touch();

        let parent_dir = target_path.parent().unwrap_or_else(|| Path::new("."));
        fs::create_dir_all(parent_dir)?;

        let temp_filename = format!(
            "{}.tmp.{}",
            target_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or(PROFILE_FILE_NAME),
            Uuid::new_v4()
        );
        let temp_path = parent_dir.join(temp_filename);

        struct TempFileGuard<'a> {
            path: &'a Path,
            active: bool,
        }

        impl<'a> Drop for TempFileGuard<'a> {
            fn drop(&mut self) {
                if self.active {
                    let _ = fs::remove_file(self.path);
                }
            }
        }

        let mut guard = TempFileGuard {
            path: &temp_path,
            active: true,
        };

        let json_bytes = serde_json::to_vec_pretty(&self)?;

        {
            let mut file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&temp_path)?;

            file.write_all(&json_bytes)?;
            file.flush()?;
            file.sync_all()?;
        }

        fs::rename(&temp_path, target_path).map_err(|e| {
            let _ = fs::remove_file(&temp_path);
            ProfileError::Io(e)
        })?;

        guard.active = false;
        Ok(())
    }

    pub fn save_to_dir(&mut self, dir_path: &Path) -> Result<(), ProfileError> {
        let target_path = dir_path.join(PROFILE_FILE_NAME);
        self.save_to_file(&target_path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn test_profile_creation_and_defaults() {
        let profile = ServerProfile::new(
            "Survival SMP",
            "Paper",
            "1.20.4",
            PathBuf::from("/servers/survival"),
        );

        assert_eq!(profile.name, "Survival SMP");
        assert_eq!(profile.core, "Paper");
        assert_eq!(profile.version, "1.20.4");
        assert_eq!(profile.port, 25565);
        assert_eq!(profile.ram_min_mb, 1024);
        assert_eq!(profile.ram_max_mb, 2048);
        assert!(!profile.autostart);
        assert!(profile.java_path.is_none());
        assert!(profile.jvm_flags.is_empty());
        assert!(profile.validate().is_ok());
    }

    #[test]
    fn test_validation_rules() {
        let mut profile = ServerProfile::new("Test", "Paper", "1.20.4", PathBuf::from("."));

        profile.port = 0;
        assert!(profile.validate().is_err());

        profile.port = 25565;
        profile.ram_min_mb = 4096;
        profile.ram_max_mb = 2048;
        assert!(profile.validate().is_err());

        profile.ram_min_mb = 1024;
        profile.name = "   ".to_string();
        assert!(profile.validate().is_err());

        profile.name = "Test".to_string();
        profile.core = "".to_string();
        assert!(profile.validate().is_err());
    }

    #[test]
    fn test_autostart_and_touch_updates_timestamp() {
        let mut profile = ServerProfile::new("Test", "Paper", "1.20.4", PathBuf::from("."));
        let initial_updated_at = profile.updated_at.clone();

        std::thread::sleep(std::time::Duration::from_millis(15));
        profile.set_autostart(true);

        assert!(profile.autostart);
        assert_ne!(profile.updated_at, initial_updated_at);
    }

    #[test]
    fn test_atomic_save_and_load_roundtrip() {
        let temp_dir = tempdir().expect("Failed to create tempdir");
        let dir_path = temp_dir.path();

        let mut profile = ServerProfile::new(
            "Production Server",
            "Purpur",
            "1.20.4",
            dir_path.to_path_buf(),
        );
        profile.port = 25570;
        profile.ram_min_mb = 2048;
        profile.ram_max_mb = 8192;
        profile.jvm_flags = vec!["-XX:+UseG1GC".to_string()];

        profile
            .save_to_dir(dir_path)
            .expect("Failed to save profile");

        let target_file = dir_path.join(PROFILE_FILE_NAME);
        assert!(target_file.exists());

        let entries: Vec<_> = fs::read_dir(dir_path)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        assert_eq!(entries, vec![PROFILE_FILE_NAME.to_string()]);

        let loaded = ServerProfile::load_from_dir(dir_path).expect("Failed to load profile");
        assert_eq!(profile, loaded);
    }
}
