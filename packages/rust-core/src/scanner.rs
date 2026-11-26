use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader};
use std::path::{Path, PathBuf};

static RE_MC_VERSION: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"MC:\s*(\d+\.\d+(?:\.\d+)?)").unwrap());
static RE_FALLBACK_MC_VERSION: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"1\.\d+(?:\.\d+)?").unwrap());

/// Поддерживаемые типы ядер серверов Minecraft.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ServerCore {
    Paper,
    Purpur,
    Fabric,
    NeoForge,
    Forge,
    Mohist,
    Folia,
    Vanilla,
    Unknown(String),
}

impl std::fmt::Display for ServerCore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ServerCore::Paper => write!(f, "Paper"),
            ServerCore::Purpur => write!(f, "Purpur"),
            ServerCore::Fabric => write!(f, "Fabric"),
            ServerCore::NeoForge => write!(f, "NeoForge"),
            ServerCore::Forge => write!(f, "Forge"),
            ServerCore::Mohist => write!(f, "Mohist"),
            ServerCore::Folia => write!(f, "Folia"),
            ServerCore::Vanilla => write!(f, "Vanilla"),
            ServerCore::Unknown(name) => write!(f, "Unknown ({})", name),
        }
    }
}

/// Распарсенные параметры из server.properties.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerProperties {
    pub motd: String,
    pub server_port: u16,
    pub max_players: u32,
    pub online_mode: bool,
    pub difficulty: String,
    pub pvp: bool,
    pub gamemode: String,
    pub level_name: String,
    pub raw: HashMap<String, String>,
}

impl Default for ServerProperties {
    fn default() -> Self {
        Self {
            motd: "A Minecraft Server".to_string(),
            server_port: 25565,
            max_players: 20,
            online_mode: true,
            difficulty: "easy".to_string(),
            pvp: true,
            gamemode: "survival".to_string(),
            level_name: "world".to_string(),
            raw: HashMap::new(),
        }
    }
}

/// Информация об отдельном мире Minecraft.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorldInfo {
    pub name: String,
    pub path: PathBuf,
    pub size_bytes: u64,
    pub has_level_dat: bool,
    pub has_region: bool,
    pub has_nether: bool,
    pub has_the_end: bool,
    pub level_name: Option<String>,
}

/// Информация об установленном плагине (.jar).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    pub name: String,
    pub file_name: String,
    pub path: PathBuf,
    pub size_bytes: u64,
    pub is_enabled: bool,
    pub version: Option<String>,
    pub description: Option<String>,
}

/// Информация об установленном моде (.jar).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModInfo {
    pub name: String,
    pub file_name: String,
    pub path: PathBuf,
    pub size_bytes: u64,
    pub is_enabled: bool,
    pub version: Option<String>,
}

/// Специфичная для CraftSphere конфигурация сервера (craftsphere-server.json).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CraftsphereServerConfig {
    pub id: Option<String>,
    pub name: Option<String>,
    pub description: Option<String>,
    pub version: Option<String>,
    #[serde(alias = "gameVersion", alias = "game_version", alias = "minecraftVersion")]
    pub game_version: Option<String>,
    #[serde(alias = "software", alias = "core")]
    pub software: Option<String>,
    pub icon: Option<String>,
    pub tags: Option<Vec<String>>,
    pub java_path: Option<String>,
    pub jvm_args: Option<Vec<String>>,
    pub auto_start: Option<bool>,
    pub created_at: Option<String>,
    #[serde(flatten)]
    pub extra: HashMap<String, serde_json::Value>,
}

/// Полная сводная информация о сервере после сканирования.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerInfo {
    pub root_path: PathBuf,
    pub core: ServerCore,
    pub core_version: Option<String>,
    pub properties: Option<ServerProperties>,
    pub craftsphere_config: Option<CraftsphereServerConfig>,
    pub eula_accepted: Option<bool>,
    pub worlds: Vec<WorldInfo>,
    pub plugins: Vec<PluginInfo>,
    pub mods: Vec<ModInfo>,
    pub total_size_bytes: u64,
}

/// Функция верхнего уровня для вызова сканера из N-API (lib.rs) и CLI
pub fn scan_directory<P: AsRef<Path>>(dir: P) -> io::Result<ServerInfo> {
    ServerScanner::scan_server(dir)
}

pub struct ServerScanner;

impl ServerScanner {
    /// Выполняет полное сканирование сервера по указанному корневому каталогу.
    pub fn scan_server<P: AsRef<Path>>(server_root: P) -> io::Result<ServerInfo> {
        let root = server_root.as_ref().to_path_buf();
        if !root.exists() || !root.is_dir() {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                format!("Путь сервера не существует или не является папкой: {:?}", root),
            ));
        }

        let properties = Self::scan_server_properties(&root)?;
        let craftsphere_config = Self::scan_craftsphere_config(&root)?;
        let core = Self::detect_server_core(&root)?;
        let eula_accepted = Self::scan_eula(&root);
        let worlds = Self::scan_worlds(&root)?;
        let plugins = Self::scan_plugins(&root)?;
        let mods = Self::scan_mods(&root)?;
        let total_size_bytes = Self::calculate_directory_size(&root)?;

        let core_version = Self::extract_core_version(&root, &core);

        Ok(ServerInfo {
            root_path: root,
            core,
            core_version,
            properties,
            craftsphere_config,
            eula_accepted,
            worlds,
            plugins,
            mods,
            total_size_bytes,
        })
    }

    /// Проверяет наличие и статус eula.txt
    pub fn scan_eula<P: AsRef<Path>>(root: P) -> Option<bool> {
        let path = root.as_ref().join("eula.txt");
        if !path.exists() {
            return None;
        }
        if let Ok(content) = fs::read_to_string(path) {
            for line in content.lines() {
                let trimmed = line.trim();
                if trimmed.starts_with('#') || trimmed.is_empty() {
                    continue;
                }
                if let Some(idx) = trimmed.find('=') {
                    let key = trimmed[..idx].trim();
                    let val = trimmed[idx + 1..].trim();
                    if key.eq_ignore_ascii_case("eula") {
                        return Some(val.eq_ignore_ascii_case("true"));
                    }
                }
            }
        }
        None
    }

    /// Парсит файл server.properties, если он существует.
    pub fn scan_server_properties<P: AsRef<Path>>(root: P) -> io::Result<Option<ServerProperties>> {
        let path = root.as_ref().join("server.properties");
        if !path.exists() {
            return Ok(None);
        }
        let parsed = Self::parse_properties_file(&path)?;
        Ok(Some(parsed))
    }

    /// Парсит содержимое файла server.properties.
    pub fn parse_properties_file<P: AsRef<Path>>(path: P) -> io::Result<ServerProperties> {
        let file = File::open(path)?;
        let reader = BufReader::new(file);
        let mut raw = HashMap::new();

        for line_res in reader.lines() {
            let line = line_res?;
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with('!') {
                continue;
            }

            if let Some(idx) = trimmed.find('=') {
                let key = trimmed[..idx].trim().to_string();
                let value = trimmed[idx + 1..].trim().to_string();
                raw.insert(key, value);
            }
        }

        let motd = raw.get("motd").cloned().unwrap_or_else(|| "A Minecraft Server".to_string());
        let server_port = raw
            .get("server-port")
            .or_else(|| raw.get("port"))
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(25565);

        let max_players = raw
            .get("max-players")
            .and_then(|v| v.parse::<u32>().ok())
            .unwrap_or(20);

        let online_mode = raw
            .get("online-mode")
            .map(|v| v.eq_ignore_ascii_case("true"))
            .unwrap_or(true);

        let difficulty = raw
            .get("difficulty")
            .cloned()
            .unwrap_or_else(|| "easy".to_string());

        let pvp = raw
            .get("pvp")
            .map(|v| v.eq_ignore_ascii_case("true"))
            .unwrap_or(true);

        let gamemode = raw
            .get("gamemode")
            .cloned()
            .unwrap_or_else(|| "survival".to_string());

        let level_name = raw
            .get("level-name")
            .cloned()
            .unwrap_or_else(|| "world".to_string());

        Ok(ServerProperties {
            motd,
            server_port,
            max_players,
            online_mode,
            difficulty,
            pvp,
            gamemode,
            level_name,
            raw,
        })
    }

    /// Парсит craftsphere-server.json при наличии.
    pub fn scan_craftsphere_config<P: AsRef<Path>>(
        root: P,
    ) -> io::Result<Option<CraftsphereServerConfig>> {
        let path = root.as_ref().join("craftsphere-server.json");
        if !path.exists() {
            return Ok(None);
        }

        let content = fs::read_to_string(&path)?;
        let config: CraftsphereServerConfig = serde_json::from_str(&content).map_err(|e| {
            io::Error::new(
                io::ErrorKind::InvalidData,
                format!("Ошибка парсинга craftsphere-server.json: {}", e),
            )
        })?;

        Ok(Some(config))
    }

    /// Определяет ядро сервера по наличию характерных файлов конфигурации, jar-файлов и папок.
    pub fn detect_server_core<P: AsRef<Path>>(root: P) -> io::Result<ServerCore> {
        let r = root.as_ref();

        // 0. Проверяем version_history.json
        let version_history_path = r.join("version_history.json");
        if version_history_path.exists() {
            if let Ok(content) = fs::read_to_string(&version_history_path) {
                let lower = content.to_lowercase();
                if lower.contains("paper") {
                    return Ok(ServerCore::Paper);
                }
                if lower.contains("purpur") {
                    return Ok(ServerCore::Purpur);
                }
                if lower.contains("folia") {
                    return Ok(ServerCore::Folia);
                }
            }
        }

        // 1. Folia
        if r.join("folia.yml").exists() || r.join("config").join("folia-global.yml").exists() {
            return Ok(ServerCore::Folia);
        }

        // 2. Purpur
        if r.join("purpur.yml").exists() {
            return Ok(ServerCore::Purpur);
        }

        // 3. Mohist
        if r.join("mohist.yml").exists() || r.join("mohist-config").exists() {
            return Ok(ServerCore::Mohist);
        }

        // 4. Paper
        if r.join("paper.yml").exists()
            || r.join("config").join("paper-global.yml").exists()
            || r.join(".paper-remapped").exists()
            || r.join("libraries").join("io").join("papermc").exists()
        {
            return Ok(ServerCore::Paper);
        }

        // 5. NeoForge
        if r.join("libraries").join("net").join("neoforged").exists() {
            return Ok(ServerCore::NeoForge);
        }

        // 6. Forge
        if r.join("libraries").join("net").join("minecraftforge").exists()
            || r.join("defaultconfigs").exists()
        {
            return Ok(ServerCore::Forge);
        }

        // 7. Fabric
        if r.join(".fabric").exists()
            || r.join("fabric-server-launcher.jar").exists()
            || r.join("fabric-server-launch.jar").exists()
        {
            return Ok(ServerCore::Fabric);
        }

        // Проверяем jar-файлы в корне каталога
        if let Ok(entries) = fs::read_dir(r) {
            let mut jar_names = Vec::new();
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_file() {
                    if let Some(ext) = path.extension() {
                        if ext.eq_ignore_ascii_case("jar") {
                            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                                jar_names.push(name.to_lowercase());
                            }
                        }
                    }
                }
            }

            for name in &jar_names {
                if name.contains("folia") {
                    return Ok(ServerCore::Folia);
                }
                if name.contains("purpur") {
                    return Ok(ServerCore::Purpur);
                }
                if name.contains("mohist") {
                    return Ok(ServerCore::Mohist);
                }
                if name.contains("paper") {
                    return Ok(ServerCore::Paper);
                }
                if name.contains("neoforge") {
                    return Ok(ServerCore::NeoForge);
                }
                if name.contains("forge") {
                    return Ok(ServerCore::Forge);
                }
                if name.contains("fabric") {
                    return Ok(ServerCore::Fabric);
                }
            }

            // Vanilla проверка
            for name in &jar_names {
                if name == "server.jar" || name.starts_with("minecraft_server") {
                    return Ok(ServerCore::Vanilla);
                }
            }

            if let Some(first_jar) = jar_names.first() {
                return Ok(ServerCore::Unknown(first_jar.clone()));
            }
        }

        if r.join("server.properties").exists() {
            return Ok(ServerCore::Vanilla);
        }

        Ok(ServerCore::Unknown("Unrecognized".to_string()))
    }

    /// Извлекает версию ядра из имени jar-файла или version_history.json.
    fn extract_core_version<P: AsRef<Path>>(root: P, core: &ServerCore) -> Option<String> {
        let r = root.as_ref();

        // 1. Проверяем version_history.json
        let version_history_path = r.join("version_history.json");
        if version_history_path.exists() {
            if let Ok(content) = fs::read_to_string(&version_history_path) {
                if let Some(caps) = RE_MC_VERSION.captures(&content) {
                    if let Some(m) = caps.get(1) {
                        return Some(m.as_str().to_string());
                    }
                }
                if let Some(m) = RE_FALLBACK_MC_VERSION.find(&content) {
                    return Some(m.as_str().to_string());
                }
            }
        }

        // 2. Ищем в jar файлах
        if let Ok(entries) = fs::read_dir(r) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_file() {
                    if let Some(ext) = path.extension() {
                        if ext.eq_ignore_ascii_case("jar") {
                            if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                                let lower = stem.to_lowercase();
                                let target_core = match core {
                                    ServerCore::Paper => "paper",
                                    ServerCore::Purpur => "purpur",
                                    ServerCore::Fabric => "fabric",
                                    ServerCore::NeoForge => "neoforge",
                                    ServerCore::Forge => "forge",
                                    ServerCore::Mohist => "mohist",
                                    ServerCore::Folia => "folia",
                                    _ => "",
                                };
                                if !target_core.is_empty() && lower.contains(target_core) {
                                    return Self::extract_version_from_name(stem);
                                }
                            }
                        }
                    }
                }
            }
        }
        None
    }

    /// Рекурсивно ищет миры сервера.
    pub fn scan_worlds<P: AsRef<Path>>(root: P) -> io::Result<Vec<WorldInfo>> {
        let mut worlds = Vec::new();
        let r = root.as_ref();

        Self::find_worlds_recursive(r, r, 0, 3, &mut worlds)?;
        worlds.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(worlds)
    }

    fn find_worlds_recursive(
        base_root: &Path,
        current_dir: &Path,
        depth: usize,
        max_depth: usize,
        acc: &mut Vec<WorldInfo>,
    ) -> io::Result<()> {
        if depth > max_depth {
            return Ok(());
        }

        let entries = match fs::read_dir(current_dir) {
            Ok(e) => e,
            Err(_) => return Ok(()),
        };

        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                let dir_name = path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("")
                    .to_string();

                if dir_name.starts_with('.')
                    || dir_name == "libraries"
                    || dir_name == "plugins"
                    || dir_name == "mods"
                    || dir_name == "logs"
                    || dir_name == "crash-reports"
                    || dir_name == "cache"
                    || dir_name == "config"
                {
                    continue;
                }

                let has_level_dat = path.join("level.dat").is_file();
                let has_region = path.join("region").is_dir();
                let has_nether = path.join("DIM-1").is_dir();
                let has_the_end = path.join("DIM1").is_dir();

                if has_level_dat || has_region {
                    let size_bytes = Self::calculate_directory_size(&path)?;
                    let relative_name = path
                        .strip_prefix(base_root)
                        .ok()
                        .and_then(|p| p.to_str())
                        .map(|s| s.replace('\\', "/"))
                        .unwrap_or(dir_name.clone());

                    acc.push(WorldInfo {
                        name: relative_name,
                        path: path.clone(),
                        size_bytes,
                        has_level_dat,
                        has_region,
                        has_nether,
                        has_the_end,
                        level_name: Some(dir_name),
                    });
                } else {
                    Self::find_worlds_recursive(base_root, &path, depth + 1, max_depth, acc)?;
                }
            }
        }

        Ok(())
    }

    /// Сканирует установленные плагины в папке `plugins/`.
    pub fn scan_plugins<P: AsRef<Path>>(root: P) -> io::Result<Vec<PluginInfo>> {
        let plugins_dir = root.as_ref().join("plugins");
        if !plugins_dir.exists() || !plugins_dir.is_dir() {
            return Ok(Vec::new());
        }

        let mut plugins = Vec::new();
        let entries = fs::read_dir(&plugins_dir)?;

        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                if let Some(file_name) = path.file_name().and_then(|n| n.to_str()) {
                    let is_jar = file_name.ends_with(".jar");
                    let is_disabled = file_name.ends_with(".jar.disabled");

                    if is_jar || is_disabled {
                        let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
                        let clean_stem = if is_disabled {
                            file_name.trim_end_matches(".disabled").trim_end_matches(".jar")
                        } else {
                            file_name.trim_end_matches(".jar")
                        };

                        let (name, version) = Self::parse_name_and_version(clean_stem);

                        plugins.push(PluginInfo {
                            name,
                            file_name: file_name.to_string(),
                            path: path.clone(),
                            size_bytes,
                            is_enabled: !is_disabled,
                            version,
                            description: None,
                        });
                    }
                }
            }
        }

        plugins.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(plugins)
    }

    /// Сканирует установленные моды в папке `mods/`.
    pub fn scan_mods<P: AsRef<Path>>(root: P) -> io::Result<Vec<ModInfo>> {
        let mods_dir = root.as_ref().join("mods");
        if !mods_dir.exists() || !mods_dir.is_dir() {
            return Ok(Vec::new());
        }

        let mut mods = Vec::new();
        let entries = fs::read_dir(&mods_dir)?;

        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                if let Some(file_name) = path.file_name().and_then(|n| n.to_str()) {
                    let is_jar = file_name.ends_with(".jar");
                    let is_disabled = file_name.ends_with(".jar.disabled");

                    if is_jar || is_disabled {
                        let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
                        let clean_stem = if is_disabled {
                            file_name.trim_end_matches(".disabled").trim_end_matches(".jar")
                        } else {
                            file_name.trim_end_matches(".jar")
                        };

                        let (name, version) = Self::parse_name_and_version(clean_stem);

                        mods.push(ModInfo {
                            name,
                            file_name: file_name.to_string(),
                            path: path.clone(),
                            size_bytes,
                            is_enabled: !is_disabled,
                            version,
                        });
                    }
                }
            }
        }

        mods.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(mods)
    }

    /// Подсчитывает суммарный размер файлов директории в байтах.
    pub fn calculate_directory_size<P: AsRef<Path>>(path: P) -> io::Result<u64> {
        let mut total_size = 0;
        let mut stack = vec![path.as_ref().to_path_buf()];

        while let Some(current) = stack.pop() {
            if current.is_file() {
                total_size += current.metadata().map(|m| m.len()).unwrap_or(0);
            } else if current.is_dir() {
                if let Ok(entries) = fs::read_dir(&current) {
                    for entry in entries.flatten() {
                        let child_path = entry.path();
                        if child_path.is_dir() {
                            stack.push(child_path);
                        } else if child_path.is_file() {
                            total_size += entry.metadata().map(|m| m.len()).unwrap_or(0);
                        }
                    }
                }
            }
        }

        Ok(total_size)
    }

    fn parse_name_and_version(stem: &str) -> (String, Option<String>) {
        if let Some(idx) = stem.find(['-', '_', '+']) {
            let candidate_ver = &stem[idx + 1..];
            if candidate_ver.chars().any(|c| c.is_ascii_digit()) {
                return (stem[..idx].to_string(), Some(candidate_ver.to_string()));
            }
        }
        (stem.to_string(), None)
    }

    fn extract_version_from_name(stem: &str) -> Option<String> {
        let parts: Vec<&str> = stem.split(['-', '_']).collect();
        for part in parts.iter().rev() {
            if part.chars().any(|c| c.is_ascii_digit()) && part.contains('.') {
                return Some(part.to_string());
            }
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::File;
    use std::io::Write;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn create_test_dir(prefix: &str) -> PathBuf {
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("craftsphere_test_{}_{}", prefix, timestamp));
        fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn test_parse_server_properties() {
        let dir = create_test_dir("props");
        let file_path = dir.join("server.properties");
        let content = r#"
# Minecraft server properties
motd=CraftSphere Test Server
server-port=25577
max-players=50
online-mode=false
difficulty=hard
pvp=true
gamemode=creative
level-name=custom_world
custom-key=custom-value
"#;
        fs::write(&file_path, content).unwrap();

        let props = ServerScanner::parse_properties_file(&file_path).unwrap();
        assert_eq!(props.motd, "CraftSphere Test Server");
        assert_eq!(props.server_port, 25577);
        assert_eq!(props.max_players, 50);
        assert!(!props.online_mode);
        assert_eq!(props.difficulty, "hard");
        assert!(props.pvp);
        assert_eq!(props.gamemode, "creative");
        assert_eq!(props.level_name, "custom_world");
        assert_eq!(props.raw.get("custom-key").unwrap(), "custom-value");

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn test_detect_cores() {
        let paper_dir = create_test_dir("paper");
        File::create(paper_dir.join("paper.yml")).unwrap();
        assert_eq!(
            ServerScanner::detect_server_core(&paper_dir).unwrap(),
            ServerCore::Paper
        );
        let _ = fs::remove_dir_all(paper_dir);

        let purpur_dir = create_test_dir("purpur");
        File::create(purpur_dir.join("purpur.yml")).unwrap();
        assert_eq!(
            ServerScanner::detect_server_core(&purpur_dir).unwrap(),
            ServerCore::Purpur
        );
        let _ = fs::remove_dir_all(purpur_dir);

        let folia_dir = create_test_dir("folia");
        File::create(folia_dir.join("folia.yml")).unwrap();
        assert_eq!(
            ServerScanner::detect_server_core(&folia_dir).unwrap(),
            ServerCore::Folia
        );
        let _ = fs::remove_dir_all(folia_dir);

        let fabric_dir = create_test_dir("fabric");
        File::create(fabric_dir.join("fabric-server-launcher.jar")).unwrap();
        assert_eq!(
            ServerScanner::detect_server_core(&fabric_dir).unwrap(),
            ServerCore::Fabric
        );
        let _ = fs::remove_dir_all(fabric_dir);

        let neoforge_dir = create_test_dir("neoforge");
        fs::create_dir_all(neoforge_dir.join("libraries/net/neoforged")).unwrap();
        assert_eq!(
            ServerScanner::detect_server_core(&neoforge_dir).unwrap(),
            ServerCore::NeoForge
        );
        let _ = fs::remove_dir_all(neoforge_dir);

        let forge_dir = create_test_dir("forge");
        fs::create_dir_all(forge_dir.join("libraries/net/minecraftforge")).unwrap();
        assert_eq!(
            ServerScanner::detect_server_core(&forge_dir).unwrap(),
            ServerCore::Forge
        );
        let _ = fs::remove_dir_all(forge_dir);

        let mohist_dir = create_test_dir("mohist");
        File::create(mohist_dir.join("mohist.yml")).unwrap();
        assert_eq!(
            ServerScanner::detect_server_core(&mohist_dir).unwrap(),
            ServerCore::Mohist
        );
        let _ = fs::remove_dir_all(mohist_dir);

        let vanilla_dir = create_test_dir("vanilla");
        File::create(vanilla_dir.join("server.jar")).unwrap();
        assert_eq!(
            ServerScanner::detect_server_core(&vanilla_dir).unwrap(),
            ServerCore::Vanilla
        );
        let _ = fs::remove_dir_all(vanilla_dir);
    }

    #[test]
    fn test_scan_worlds_and_size() {
        let dir = create_test_dir("world_scan");
        let world_dir = dir.join("world");
        fs::create_dir_all(&world_dir).unwrap();
        fs::create_dir_all(world_dir.join("region")).unwrap();
        fs::create_dir_all(world_dir.join("DIM-1")).unwrap();
        fs::create_dir_all(world_dir.join("DIM1")).unwrap();

        let mut level_dat = File::create(world_dir.join("level.dat")).unwrap();
        level_dat.write_all(b"mock level.dat content").unwrap();

        let mut mca = File::create(world_dir.join("region/r.0.0.mca")).unwrap();
        mca.write_all(b"1234567890").unwrap();

        let worlds = ServerScanner::scan_worlds(&dir).unwrap();
        assert_eq!(worlds.len(), 1);
        let w = &worlds[0];
        assert_eq!(w.name, "world");
        assert!(w.has_level_dat);
        assert!(w.has_region);
        assert!(w.has_nether);
        assert!(w.has_the_end);
        assert!(w.size_bytes > 0);

        let _ = fs::remove_dir_all(dir);
    }
}
