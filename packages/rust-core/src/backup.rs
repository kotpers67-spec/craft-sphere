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
    #[serde(alias = "full_server")]
    Full,
    #[serde(alias = "world")]
    WorldOnly,
    #[serde(alias = "configs")]
    ConfigsOnly,
}

impl std::str::FromStr for BackupType {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.trim().to_ascii_lowercase().as_str() {
            "full" | "full_server" => Ok(BackupType::Full),
            "world_only" | "world" => Ok(BackupType::WorldOnly),
            "configs_only" | "configs" | "config" => Ok(BackupType::ConfigsOnly),
            other => Err(format!(
                "Неизвестный тип бэкапа '{other}': ожидается full, world_only или configs_only"
            )),
        }
    }
}

impl fmt::Display for BackupType {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            BackupType::Full => write!(f, "full"),
            BackupType::WorldOnly => write!(f, "world_only"),
            BackupType::ConfigsOnly => write!(f, "configs_only"),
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
    pub exclude_backups_dir: bool,
    pub custom_name: Option<String>,
    pub custom_exclusions: Vec<String>,
    pub compression_method: CompressionMethod,
}

impl Default for BackupOptions {
    fn default() -> Self {
        Self {
            backup_type: BackupType::Full,
            exclude_backups_dir: true,
            custom_name: None,
            custom_exclusions: Vec::new(),
            compression_method: CompressionMethod::Deflated,
        }
    }
}

/// Опции создания бэкапа для N-API (десериализация из JSON).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupOptionsInput {
    #[serde(default, alias = "backup_type")]
    pub backup_type: Option<BackupType>,
    #[serde(default, alias = "exclude_backups_dir")]
    pub exclude_backups_dir: Option<bool>,
    #[serde(default, alias = "custom_name")]
    pub custom_name: Option<String>,
    #[serde(default, alias = "custom_exclusions")]
    pub custom_exclusions: Option<Vec<String>>,
}

impl BackupOptionsInput {
    pub fn into_options(self) -> BackupOptions {
        BackupOptions {
            backup_type: self.backup_type.unwrap_or(BackupType::Full),
            exclude_backups_dir: self.exclude_backups_dir.unwrap_or(true),
            custom_name: self.custom_name,
            custom_exclusions: self.custom_exclusions.unwrap_or_default(),
            compression_method: CompressionMethod::Deflated,
        }
    }
}

const WORLD_CONTENT_ENTRIES: &[&str] = &[
    "level.dat",
    "level.dat_old",
    "region",
    "entities",
    "poi",
    "playerdata",
    "advancements",
    "stats",
    "data",
    "datapacks",
    "dimensions",
    "dim-1",
    "dim1",
    "icon.png",
];

const CONFIG_EXTENSIONS: &[&str] = &[
    "properties",
    "yml",
    "yaml",
    "json",
    "toml",
    "conf",
    "cfg",
    "ini",
    "txt",
];

fn sanitize_backup_name(raw: &str) -> Result<String, BackupError> {
    let trimmed = raw.trim();
    let stripped = trimmed
        .strip_suffix(".zip")
        .or_else(|| trimmed.strip_suffix(".ZIP"))
        .unwrap_or(trimmed);

    let last_segment = stripped.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = last_segment
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let cleaned = cleaned.trim_matches(|c| c == '.' || c == ' ' || c == '_').to_string();

    if cleaned.is_empty() || cleaned == "." || cleaned == ".." {
        return Err(BackupError::DestinationError(format!(
            "Некорректное имя бэкапа: '{raw}'"
        )));
    }
    let truncated: String = cleaned.chars().take(120).collect();
    Ok(truncated)
}

fn detect_world_dirs(source_dir: &Path) -> (bool, Vec<String>) {
    if source_dir.join("level.dat").is_file() || source_dir.join("region").is_dir() {
        return (true, Vec::new());
    }

    let mut worlds: Vec<String> = Vec::new();
    if let Ok(content) = fs::read_to_string(source_dir.join("server.properties")) {
        if let Ok(props) = crate::properties::JavaProperties::parse(&content) {
            if let Some(level_name) = props.get("level-name") {
                let ln = level_name.trim().to_ascii_lowercase();
                if !ln.is_empty() {
                    worlds.push(ln.clone());
                    worlds.push(format!("{ln}_nether"));
                    worlds.push(format!("{ln}_the_end"));
                }
            }
        }
    }

    if let Ok(entries) = fs::read_dir(source_dir) {
        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else { continue };
            if !ft.is_dir() || ft.is_symlink() {
                continue;
            }
            let p = entry.path();
            if p.join("level.dat").is_file()
                || p.join("region").is_dir()
                || p.join("DIM-1").is_dir()
                || p.join("DIM1").is_dir()
            {
                let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
                if !worlds.contains(&name) {
                    worlds.push(name);
                }
            }
        }
    }

    (false, worlds)
}

fn is_world_path(rel_normalized_lower: &str, source_is_world: bool, world_dirs: &[String]) -> bool {
    if source_is_world {
        return true;
    }
    let first = rel_normalized_lower.split('/').next().unwrap_or("");
    if WORLD_CONTENT_ENTRIES.contains(&first) {
        return true;
    }
    if world_dirs.iter().any(|w| first == w.as_str()) {
        return true;
    }
    // Совместимость со стандартными именами миров при вызове should_exclude_path напрямую
    if world_dirs.is_empty()
        && (first == "world" || first == "world_nether" || first == "world_the_end")
    {
        return true;
    }
    false
}

fn is_config_path(rel_normalized_lower: &str, is_dir: bool) -> bool {
    let first = rel_normalized_lower.split('/').next().unwrap_or("");
    // Исключаем тяжёлые/неконфигурационные каталоги
    if matches!(
        first,
        "libraries" | "versions" | "cache" | ".cache" | ".paper-remapped" | "mods" | "world"
            | "world_nether" | "world_the_end" | "region" | "playerdata" | "entities" | "poi"
            | "dim-1" | "dim1"
    ) {
        return false;
    }
    if is_dir {
        // Разрешаем обход в config/, defaultconfigs/, plugins/ (для конфигов плагинов) и т.д.
        return matches!(first, "config" | "defaultconfigs" | "plugins")
            || !rel_normalized_lower.contains('/');
    }
    let file_name = rel_normalized_lower.rsplit('/').next().unwrap_or("");
    if file_name.ends_with(".jar") || file_name.ends_with(".jar.disabled") {
        return false;
    }
    if let Some((_, ext)) = file_name.rsplit_once('.') {
        if CONFIG_EXTENSIONS.contains(&ext) {
            return true;
        }
    }
    false
}

pub fn should_exclude_path_with_options(
    rel_path: &Path,
    backup_type: BackupType,
    exclude_backups_dir: bool,
    custom_exclusions: &[String],
    source_is_world: bool,
    world_dirs: &[String],
    is_dir: bool,
) -> bool {
    let normalized_path = rel_path.to_string_lossy().replace('\\', "/");
    let lower_path = normalized_path.to_ascii_lowercase();
    let file_name = rel_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("");
    let lower_name = file_name.to_ascii_lowercase();

    for pattern in custom_exclusions {
        if !pattern.is_empty() && (normalized_path.contains(pattern) || file_name == pattern) {
            return true;
        }
    }

    // 1. Блокировка файла сессии Minecraft
    if lower_name == "session.lock" {
        return true;
    }

    // 2. Временные и промежуточные файлы
    if lower_name.ends_with(".tmp")
        || lower_name.starts_with(".tmp")
        || lower_path.ends_with(".tmp")
        || lower_name.ends_with(".old")
        || lower_name == ".ds_store"
        || lower_name == "thumbs.db"
    {
        return true;
    }

    // 3. Отчеты о сбоях (crash-reports)
    if lower_path.starts_with("crash-reports/")
        || lower_path.contains("/crash-reports/")
        || lower_path == "crash-reports"
        || (lower_name.starts_with("crash-") && lower_name.ends_with(".txt"))
    {
        return true;
    }

    // 4. Логи (logs)
    if lower_path.starts_with("logs/")
        || lower_path.contains("/logs/")
        || lower_path == "logs"
    {
        return true;
    }

    // 5. Директория бэкапов (backups) — только если включён флаг exclude_backups_dir
    if exclude_backups_dir
        && (lower_path.starts_with("backups/")
            || lower_path.contains("/backups/")
            || lower_path == "backups")
    {
        return true;
    }

    // 6. Фильтр по типу бэкапа
    match backup_type {
        BackupType::Full => false,
        BackupType::WorldOnly => !is_world_path(&lower_path, source_is_world, world_dirs),
        BackupType::ConfigsOnly => !is_config_path(&lower_path, is_dir),
    }
}

pub fn should_exclude_path(
    rel_path: &Path,
    backup_type: BackupType,
    custom_exclusions: &[String],
) -> bool {
    should_exclude_path_with_options(
        rel_path,
        backup_type,
        true,
        custom_exclusions,
        false,
        &[],
        false,
    )
}

fn path_to_zip_entry_name(rel_path: &Path) -> String {
    rel_path
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/")
}

#[allow(clippy::too_many_arguments)]
fn add_directory_recursive<W: Write + Seek>(
    zip: &mut ZipWriter<W>,
    base_dir: &Path,
    current_dir: &Path,
    archive_path_canon: Option<&Path>,
    options: &BackupOptions,
    source_is_world: bool,
    world_dirs: &[String],
    file_options: SimpleFileOptions,
) -> Result<usize, BackupError> {
    let mut files_added = 0;
    let read_dir = fs::read_dir(current_dir)?;

    for entry_result in read_dir {
        let entry = entry_result?;
        let path = entry.path();
        let file_type = entry.file_type()?;

        // Не следуем за симлинками/junction во избежание циклов и утечек файлов
        if file_type.is_symlink() {
            continue;
        }

        // Не упаковываем сам создаваемый архив (если dst находится внутри src при include_backups)
        if let Some(target_canon) = archive_path_canon {
            if let Ok(entry_canon) = fs::canonicalize(&path) {
                if entry_canon == target_canon {
                    continue;
                }
            }
        }

        let rel_path = match path.strip_prefix(base_dir) {
            Ok(p) => p,
            Err(_) => continue,
        };

        let is_dir = file_type.is_dir();
        if should_exclude_path_with_options(
            rel_path,
            options.backup_type,
            options.exclude_backups_dir,
            &options.custom_exclusions,
            source_is_world,
            world_dirs,
            is_dir,
        ) {
            continue;
        }

        let entry_name = path_to_zip_entry_name(rel_path);

        if is_dir {
            // Для ConfigsOnly добавляем каталог только если внутри реально нашлись файлы
            if options.backup_type == BackupType::Full || options.backup_type == BackupType::WorldOnly {
                if !entry_name.is_empty() {
                    let dir_entry = if entry_name.ends_with('/') {
                        entry_name
                    } else {
                        format!("{}/", entry_name)
                    };
                    zip.add_directory(&dir_entry, file_options)?;
                }
            }
            files_added += add_directory_recursive(
                zip,
                base_dir,
                &path,
                archive_path_canon,
                options,
                source_is_world,
                world_dirs,
                file_options,
            )?;
        } else if file_type.is_file() {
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
        BackupType::WorldOnly => "backup_world",
        BackupType::Full => "backup_full",
        BackupType::ConfigsOnly => "backup_configs",
    };

    let backup_name = match options.custom_name.as_deref() {
        Some(raw) if !raw.trim().is_empty() => sanitize_backup_name(raw)?,
        _ => format!("{}_{}", default_prefix, timestamp),
    };

    let archive_file_name = format!("{}.zip", backup_name);
    let archive_path = destination_dir.join(&archive_file_name);

    let (source_is_world, world_dirs) = if options.backup_type == BackupType::WorldOnly {
        detect_world_dirs(source_dir)
    } else {
        (false, Vec::new())
    };

    let create_res: Result<(), BackupError> = (|| {
        let file = File::create(&archive_path)?;
        let archive_path_canon = fs::canonicalize(&archive_path).ok();
        let mut zip = ZipWriter::new(file);
        let file_options = SimpleFileOptions::default()
            .compression_method(options.compression_method);

        add_directory_recursive(
            &mut zip,
            source_dir,
            source_dir,
            archive_path_canon.as_deref(),
            &options,
            source_is_world,
            &world_dirs,
            file_options,
        )?;

        zip.finish()?;
        Ok(())
    })();

    if let Err(err) = create_res {
        let _ = fs::remove_file(&archive_path);
        return Err(err);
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
        assert!(should_exclude_path(Path::new("session.lock"), BackupType::WorldOnly, &[]));
        assert!(should_exclude_path(Path::new("world/session.lock"), BackupType::Full, &[]));
        assert!(should_exclude_path(Path::new("crash-reports/crash-2026.txt"), BackupType::Full, &[]));
        assert!(should_exclude_path(Path::new("logs/latest.log"), BackupType::Full, &[]));
        assert!(should_exclude_path(Path::new("test.tmp"), BackupType::WorldOnly, &[]));
        assert!(!should_exclude_path(Path::new("level.dat"), BackupType::WorldOnly, &[]));
        assert!(!should_exclude_path(Path::new("server.properties"), BackupType::Full, &[]));
        assert!(should_exclude_path(Path::new("server.properties"), BackupType::WorldOnly, &[]));
        assert!(!should_exclude_path(Path::new("server.properties"), BackupType::ConfigsOnly, &[]));
        assert!(should_exclude_path(Path::new("plugins/SomePlugin.jar"), BackupType::ConfigsOnly, &[]));
        assert!(!should_exclude_path(Path::new("plugins/SomePlugin/config.yml"), BackupType::ConfigsOnly, &[]));
        assert!(!should_exclude_path_with_options(
            Path::new("backups/old.zip"),
            BackupType::Full,
            false,
            &[],
            false,
            &[],
            false
        ));
        assert!(should_exclude_path_with_options(
            Path::new("backups/old.zip"),
            BackupType::Full,
            true,
            &[],
            false,
            &[],
            false
        ));
    }

    #[test]
    fn test_create_verify_and_rotate_backup() {
        let src = tempdir().unwrap();
        let dst = tempdir().unwrap();

        fs::write(src.path().join("server.properties"), "motd=Test").unwrap();
        fs::write(src.path().join("session.lock"), "locked").unwrap();
        fs::create_dir_all(src.path().join("logs")).unwrap();
        fs::write(src.path().join("logs/latest.log"), "log content").unwrap();
        fs::create_dir_all(src.path().join("world")).unwrap();
        fs::write(src.path().join("world/level.dat"), "world-data").unwrap();
        fs::create_dir_all(src.path().join("backups")).unwrap();
        fs::write(src.path().join("backups/prev.zip"), "prev").unwrap();
        fs::create_dir_all(src.path().join("plugins/Demo")).unwrap();
        fs::write(src.path().join("plugins/Demo.jar"), "jar").unwrap();
        fs::write(src.path().join("plugins/Demo/config.yml"), "k: v").unwrap();

        let options = BackupOptions {
            backup_type: BackupType::Full,
            exclude_backups_dir: true,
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
        assert!(!names.iter().any(|n| n.contains("backups/prev.zip")));

        let options2 = BackupOptions {
            backup_type: BackupType::Full,
            custom_name: Some("test_backup_2".to_string()),
            ..Default::default()
        };
        std::thread::sleep(std::time::Duration::from_millis(1100));
        let meta2 = create_backup(src.path(), dst.path(), options2).unwrap();
        let deleted = rotate_backups(dst.path(), 1, Some(BackupType::Full)).unwrap();
        assert!(!deleted.is_empty());
        assert!(!meta.file_path.exists());
        assert!(meta2.file_path.exists());
    }

    #[test]
    fn test_backup_types_and_exclude_backups_dir() {
        let src = tempdir().unwrap();
        let dst = tempdir().unwrap();

        fs::write(src.path().join("server.properties"), "level-name=myworld").unwrap();
        fs::create_dir_all(src.path().join("myworld")).unwrap();
        fs::write(src.path().join("myworld/level.dat"), "lvl").unwrap();
        fs::create_dir_all(src.path().join("plugins/Test")).unwrap();
        fs::write(src.path().join("plugins/Test.jar"), "jar").unwrap();
        fs::write(src.path().join("plugins/Test/settings.yml"), "a: 1").unwrap();
        fs::create_dir_all(src.path().join("backups")).unwrap();
        fs::write(src.path().join("backups/old.zip"), "old").unwrap();

        let world_meta = create_backup(
            src.path(),
            dst.path(),
            BackupOptions {
                backup_type: BackupType::WorldOnly,
                custom_name: Some("../evil/world_only".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(world_meta.name, "world_only");
        let mut wa = ZipArchive::new(File::open(&world_meta.file_path).unwrap()).unwrap();
        let wn: Vec<String> = (0..wa.len()).map(|i| wa.by_index(i).unwrap().name().to_string()).collect();
        assert!(wn.iter().any(|n| n == "myworld/level.dat"));
        assert!(!wn.iter().any(|n| n == "server.properties"));
        assert!(!wn.iter().any(|n| n.contains("Test.jar")));

        let cfg_meta = create_backup(
            src.path(),
            dst.path(),
            BackupOptions {
                backup_type: BackupType::ConfigsOnly,
                custom_name: Some("configs".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        let mut ca = ZipArchive::new(File::open(&cfg_meta.file_path).unwrap()).unwrap();
        let cn: Vec<String> = (0..ca.len()).map(|i| ca.by_index(i).unwrap().name().to_string()).collect();
        assert!(cn.iter().any(|n| n == "server.properties"));
        assert!(cn.iter().any(|n| n == "plugins/Test/settings.yml"));
        assert!(!cn.iter().any(|n| n.contains("Test.jar")));
        assert!(!cn.iter().any(|n| n.contains("level.dat")));

        let full_inc = create_backup(
            src.path(),
            dst.path(),
            BackupOptions {
                backup_type: BackupType::Full,
                exclude_backups_dir: false,
                custom_name: Some("full_inc".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        let mut fa = ZipArchive::new(File::open(&full_inc.file_path).unwrap()).unwrap();
        let fn_: Vec<String> = (0..fa.len()).map(|i| fa.by_index(i).unwrap().name().to_string()).collect();
        assert!(fn_.iter().any(|n| n == "backups/old.zip"));
    }
}
