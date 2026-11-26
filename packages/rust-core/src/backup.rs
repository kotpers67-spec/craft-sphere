//! Модуль резервного копирования серверов и миров Minecraft в ZIP-архивы.
//! Включает расчет контрольных сумм SHA-256, фильтрацию временных файлов,
//! сохранение метаданных и ротацию устаревших копий.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fmt;
use std::fs::{self, File};
use std::io::{self, BufReader, Read, Seek, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

/// Ошибки при создании и управлении резервными копиями.
#[derive(Debug)]
pub enum BackupError {
    Io(io::Error),
    Zip(zip::result::ZipError),
    SourceNotFound(PathBuf),
    NotADirectory(PathBuf),
    DestinationError(String),
    SerializationError(String),
    CorruptedArchive(String),
    ChecksumMismatch { expected: String, actual: String },
}

impl fmt::Display for BackupError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            BackupError::Io(err) => write!(f, "IO error: {}", err),
            BackupError::Zip(err) => write!(f, "Zip error: {}", err),
            BackupError::SourceNotFound(path) => {
                write!(f, "Source path does not exist: {}", path.display())
            }
            BackupError::NotADirectory(path) => {
                write!(f, "Source path is not a directory: {}", path.display())
            }
            BackupError::DestinationError(msg) => write!(f, "Destination error: {}", msg),
            BackupError::SerializationError(msg) => write!(f, "Serialization error: {}", msg),
            BackupError::CorruptedArchive(msg) => write!(f, "Corrupted archive: {}", msg),
            BackupError::ChecksumMismatch { expected, actual } => write!(
                f,
                "Checksum mismatch: expected {}, but calculated {}",
                expected, actual
            ),
        }
    }
}

impl std::error::Error for BackupError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            BackupError::Io(err) => Some(err),
            BackupError::Zip(err) => Some(err),
            _ => None,
        }
    }
}

impl From<io::Error> for BackupError {
    fn from(err: io::Error) -> Self {
        BackupError::Io(err)
    }
}

impl From<zip::result::ZipError> for BackupError {
    fn from(err: zip::result::ZipError) -> Self {
        BackupError::Zip(err)
    }
}

/// Тип создаваемой резервной копии.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BackupType {
    World,
    FullServer,
}

impl fmt::Display for BackupType {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            BackupType::World => write!(f, "world"),
            BackupType::FullServer => write!(f, "full_server"),
        }
    }
}

/// Метаданные резервной копии.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupMetadata {
    pub name: String,
    pub file_name: String,
    pub file_path: PathBuf,
    pub size_bytes: u64,
    pub timestamp: u64,
    pub sha256: String,
    pub backup_type: BackupType,
}

impl BackupMetadata {
    pub fn save_to_sidecar(&self) -> Result<PathBuf, BackupError> {
        let meta_path = self.file_path.with_extension("meta.json");
        let json = serde_json::to_string_pretty(self)
            .map_err(|e| BackupError::SerializationError(e.to_string()))?;
        fs::write(&meta_path, json)?;
        Ok(meta_path)
    }

    pub fn load_from_file(meta_path: &Path) -> Result<Self, BackupError> {
        let content = fs::read_to_string(meta_path)?;
        let metadata: BackupMetadata = serde_json::from_str(&content)
            .map_err(|e| BackupError::SerializationError(e.to_string()))?;
        Ok(metadata)
    }
}

#[derive(Debug, Clone)]
pub struct BackupOptions {
    pub backup_type: BackupType,
    pub custom_name: Option<String>,
    pub custom_exclusions: Vec<String>,
    pub compression_method: CompressionMethod,
}

impl Default for BackupOptions {
    fn default() -> Self {
        Self {
            backup_type: BackupType::World,
            custom_name: None,
            custom_exclusions: Vec::new(),
            compression_method: CompressionMethod::Deflated,
        }
    }
}

pub fn should_exclude_path(
    rel_path: &Path,
    _backup_type: BackupType,
    custom_exclusions: &[String],
) -> bool {
    let normalized_path = rel_path.to_string_lossy().replace('\\', "/");
    let file_name = rel_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("");

    for pattern in custom_exclusions {
        if normalized_path.contains(pattern) || file_name == pattern {
            return true;
        }
    }

    // 1. Блокировка файла сессии Minecraft (критично для World и FullServer)
    if file_name == "session.lock" {
        return true;
    }

    // 2. Временные и промежуточные файлы
    if file_name.ends_with(".tmp")
        || file_name.starts_with(".tmp")
        || normalized_path.ends_with(".tmp")
        || file_name.ends_with(".old")
        || file_name == ".DS_Store"
        || file_name == "thumbs.db"
    {
        return true;
    }

    // 3. Отчеты о сбоях (crash-reports)
    if normalized_path.starts_with("crash-reports/")
        || normalized_path.contains("/crash-reports/")
        || normalized_path == "crash-reports"
        || (file_name.starts_with("crash-") && file_name.ends_with(".txt"))
    {
        return true;
    }

    // 4. Логи (logs)
    if normalized_path.starts_with("logs/")
        || normalized_path.contains("/logs/")
        || normalized_path == "logs"
    {
        return true;
    }

    // 5. Директория бэкапов (backups) во избежание рекурсивного архивирования
    if normalized_path.starts_with("backups/")
        || normalized_path.contains("/backups/")
        || normalized_path == "backups"
    {
        return true;
    }

    false
}

fn path_to_zip_entry_name(rel_path: &Path) -> String {
    rel_path
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/")
}

fn add_directory_recursive<W: Write + Seek>(
    zip: &mut ZipWriter<W>,
    base_dir: &Path,
    current_dir: &Path,
    backup_type: BackupType,
    custom_exclusions: &[String],
    file_options: SimpleFileOptions,
) -> Result<usize, BackupError> {
    let mut files_added = 0;
    let read_dir = fs::read_dir(current_dir)?;

    for entry_result in read_dir {
        let entry = entry_result?;
        let path = entry.path();
        let metadata = entry.metadata()?;

        let rel_path = match path.strip_prefix(base_dir) {
            Ok(p) => p,
            Err(_) => continue,
        };

        if should_exclude_path(rel_path, backup_type, custom_exclusions) {
            continue;
        }

        let entry_name = path_to_zip_entry_name(rel_path);

        if metadata.is_dir() {
            if !entry_name.is_empty() {
                let dir_entry = if entry_name.ends_with('/') {
                    entry_name
                } else {
                    format!("{}/", entry_name)
                };
                zip.add_directory(&dir_entry, file_options)?;
            }
            files_added += add_directory_recursive(
                zip,
                base_dir,
                &path,
                backup_type,
                custom_exclusions,
                file_options,
            )?;
        } else if metadata.is_file() {
            zip.start_file(&entry_name, file_options)?;
            let mut file = File::open(&path)?;
            let mut buffer = [0u8; 65536];
            loop {
                let bytes_read = file.read(&mut buffer)?;
                if bytes_read == 0 {
                    break;
                }
                zip.write_all(&buffer[..bytes_read])?;
            }
            files_added += 1;
        }
    }

    Ok(files_added)
}

pub fn calculate_sha256(path: &Path) -> Result<String, BackupError> {
    let file = File::open(path)?;
    let mut reader = BufReader::new(file);
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 65536];

    loop {
        let count = reader.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        hasher.update(&buffer[..count]);
    }

    let result = hasher.finalize();
    Ok(format!("{:x}", result))
}

pub fn create_backup(
    source_dir: &Path,
    destination_dir: &Path,
    options: BackupOptions,
) -> Result<BackupMetadata, BackupError> {
    if !source_dir.exists() {
        return Err(BackupError::SourceNotFound(source_dir.to_path_buf()));
    }
    if !source_dir.is_dir() {
        return Err(BackupError::NotADirectory(source_dir.to_path_buf()));
    }

    if !destination_dir.exists() {
        fs::create_dir_all(destination_dir)?;
    }

    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    let default_prefix = match options.backup_type {
        BackupType::World => "backup_world",
        BackupType::FullServer => "backup_full_server",
    };

    let backup_name = options
        .custom_name
        .clone()
        .unwrap_or_else(|| format!("{}_{}", default_prefix, timestamp));

    let archive_file_name = format!("{}.zip", backup_name);
    let archive_path = destination_dir.join(&archive_file_name);

    {
        let file = File::create(&archive_path)?;
        let mut zip = ZipWriter::new(file);
        let file_options = SimpleFileOptions::default()
            .compression_method(options.compression_method);

        add_directory_recursive(
            &mut zip,
            source_dir,
            source_dir,
            options.backup_type,
            &options.custom_exclusions,
            file_options,
        )?;

        zip.finish()?;
    }

    let archive_metadata = fs::metadata(&archive_path)?;
    let size_bytes = archive_metadata.len();
    let sha256 = calculate_sha256(&archive_path)?;

    let metadata = BackupMetadata {
        name: backup_name,
        file_name: archive_file_name,
        file_path: archive_path,
        size_bytes,
        timestamp,
        sha256,
        backup_type: options.backup_type,
    };

    let _ = metadata.save_to_sidecar();
    Ok(metadata)
}

pub fn verify_backup_integrity(
    archive_path: &Path,
    expected_sha256: Option<&str>,
) -> Result<bool, BackupError> {
    if !archive_path.exists() {
        return Err(BackupError::SourceNotFound(archive_path.to_path_buf()));
    }

    if let Some(expected) = expected_sha256 {
        let actual = calculate_sha256(archive_path)?;
        if !actual.eq_ignore_ascii_case(expected) {
            return Err(BackupError::ChecksumMismatch {
                expected: expected.to_string(),
                actual,
            });
        }
    }

    let file = File::open(archive_path)?;
    let mut zip = ZipArchive::new(file)?;
    let mut buffer = [0u8; 32768];

    for i in 0..zip.len() {
        let mut zip_file = zip.by_index(i)?;
        if zip_file.is_file() {
            loop {
                let bytes_read = zip_file.read(&mut buffer)?;
                if bytes_read == 0 {
                    break;
                }
            }
        }
    }

    Ok(true)
}

/// Выполняет ротацию резервных копий: удаляет старейшие архивы и их .meta.json,
/// если количество бэкапов превышает `max_backups`.
pub fn rotate_backups(
    backup_dir: &Path,
    max_backups: usize,
    filter_type: Option<BackupType>,
) -> Result<Vec<PathBuf>, BackupError> {
    if !backup_dir.exists() || !backup_dir.is_dir() || max_backups == 0 {
        return Ok(Vec::new());
    }

    struct Entry {
        archive_path: PathBuf,
        meta_path: Option<PathBuf>,
        timestamp: u64,
    }

    let mut backups: Vec<Entry> = Vec::new();

    for entry in fs::read_dir(backup_dir)? {
        let entry = entry?;
        let path = entry.path();

        if path.is_file() && path.extension().and_then(|s| s.to_str()) == Some("zip") {
            let meta_path = path.with_extension("meta.json");
            let mut timestamp = 0u64;
            let mut matches_type = true;

            if meta_path.exists() {
                if let Ok(meta) = BackupMetadata::load_from_file(&meta_path) {
                    timestamp = meta.timestamp;
                    if let Some(target_type) = filter_type {
                        matches_type = meta.backup_type == target_type;
                    }
                }
            }

            if !matches_type {
                continue;
            }

            if timestamp == 0 {
                if let Ok(m) = entry.metadata() {
                    if let Ok(mtime) = m.modified() {
                        timestamp = mtime.duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
                    }
                }
            }

            backups.push(Entry {
                archive_path: path,
                meta_path: if meta_path.exists() { Some(meta_path) } else { None },
                timestamp,
            });
        }
    }

    backups.sort_by(|a, b| b.timestamp.cmp(&a.timestamp));

    let mut deleted_files = Vec::new();
    if backups.len() > max_backups {
        for old_backup in &backups[max_backups..] {
            if fs::remove_file(&old_backup.archive_path).is_ok() {
                deleted_files.push(old_backup.archive_path.clone());
            }
            if let Some(ref meta) = old_backup.meta_path {
                if fs::remove_file(meta).is_ok() {
                    deleted_files.push(meta.clone());
                }
            }
        }
    }

    Ok(deleted_files)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn test_exclusions() {
        assert!(should_exclude_path(Path::new("session.lock"), BackupType::World, &[]));
        assert!(should_exclude_path(Path::new("world/session.lock"), BackupType::FullServer, &[]));
        assert!(should_exclude_path(Path::new("crash-reports/crash-2026.txt"), BackupType::FullServer, &[]));
        assert!(should_exclude_path(Path::new("logs/latest.log"), BackupType::FullServer, &[]));
        assert!(should_exclude_path(Path::new("test.tmp"), BackupType::World, &[]));
        assert!(!should_exclude_path(Path::new("level.dat"), BackupType::World, &[]));
        assert!(!should_exclude_path(Path::new("server.properties"), BackupType::FullServer, &[]));
    }

    #[test]
    fn test_create_verify_and_rotate_backup() {
        let src = tempdir().unwrap();
        let dst = tempdir().unwrap();

        fs::write(src.path().join("server.properties"), "motd=Test").unwrap();
        fs::write(src.path().join("session.lock"), "locked").unwrap();
        fs::create_dir_all(src.path().join("logs")).unwrap();
        fs::write(src.path().join("logs/latest.log"), "log content").unwrap();

        let options = BackupOptions {
            backup_type: BackupType::FullServer,
            custom_name: Some("test_backup_1".to_string()),
            ..Default::default()
        };

        let meta = create_backup(src.path(), dst.path(), options).unwrap();
        assert!(meta.file_path.exists());
        assert!(meta.size_bytes > 0);
        assert!(!meta.sha256.is_empty());

        assert!(verify_backup_integrity(&meta.file_path, Some(&meta.sha256)).unwrap());

        let file = File::open(&meta.file_path).unwrap();
        let mut archive = ZipArchive::new(file).unwrap();
        let names: Vec<String> = (0..archive.len()).map(|i| archive.by_index(i).unwrap().name().to_string()).collect();
        assert!(names.contains(&"server.properties".to_string()));
        assert!(!names.iter().any(|n| n.contains("session.lock")));
        assert!(!names.iter().any(|n| n.contains("latest.log")));

        let options2 = BackupOptions {
            backup_type: BackupType::FullServer,
            custom_name: Some("test_backup_2".to_string()),
            ..Default::default()
        };
        std::thread::sleep(std::time::Duration::from_millis(1100));
        let meta2 = create_backup(src.path(), dst.path(), options2).unwrap();
        let deleted = rotate_backups(dst.path(), 1, Some(BackupType::FullServer)).unwrap();
        assert!(!deleted.is_empty());
        assert!(!meta.file_path.exists());
        assert!(meta2.file_path.exists());
    }
}
