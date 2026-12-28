//! Модуль обнаружения установленных сред Java и генерации оптимизированных JVM-флагов Aikar's Flags.
//! Поддерживает Windows (реестр, PATH, стандартные директории) и кроссплатформенное сканирование.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::env;
use std::fmt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaVersion {
    pub major: u32,
    pub minor: u32,
    pub patch: u32,
    pub build: Option<String>,
    pub full_string: String,
}

impl fmt::Display for JavaVersion {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.full_string)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaEnvironment {
    pub path: PathBuf,
    pub version: JavaVersion,
    pub is_64bit: bool,
    pub vendor: String,
    pub raw_output: String,
}

pub struct JavaDetector;

impl JavaDetector {
    pub fn detect_all() -> Vec<JavaEnvironment> {
        let mut found_paths = HashSet::new();
        let mut candidates = Vec::new();

        for env_var in &["JAVA_HOME", "JDK_HOME"] {
            if let Ok(val) = env::var(env_var) {
                let home_path = PathBuf::from(val.trim());
                if let Some(exe) = Self::resolve_java_binary(&home_path) {
                    if let Ok(canonical) = exe.canonicalize().or_else(|_| Ok::<PathBuf, std::io::Error>(exe.clone())) {
                        if found_paths.insert(canonical) {
                            candidates.push(exe);
                        }
                    }
                }
            }
        }

        if let Some(path_var) = env::var_os("PATH") {
            for dir in env::split_paths(&path_var) {
                let exe_name = if cfg!(windows) { "java.exe" } else { "java" };
                let candidate = dir.join(exe_name);
                if candidate.is_file() {
                    if let Ok(canonical) = candidate.canonicalize().or_else(|_| Ok::<PathBuf, std::io::Error>(candidate.clone())) {
                        if found_paths.insert(canonical) {
                            candidates.push(candidate);
                        }
                    }
                }
            }
        }

        #[cfg(windows)]
        {
            for reg_path in Self::scan_windows_registry() {
                if let Ok(canonical) = reg_path.canonicalize().or_else(|_| Ok::<PathBuf, std::io::Error>(reg_path.clone())) {
                    if found_paths.insert(canonical) {
                        candidates.push(reg_path);
                    }
                }
            }
        }

        for dir_path in Self::scan_standard_directories() {
            if let Ok(canonical) = dir_path.canonicalize().or_else(|_| Ok::<PathBuf, std::io::Error>(dir_path.clone())) {
                if found_paths.insert(canonical) {
                    candidates.push(dir_path);
                }
            }
        }

        let mut environments = Vec::new();
        for path in candidates {
            if let Ok(env_info) = Self::inspect_executable(&path) {
                environments.push(env_info);
            }
        }

        environments.sort_by(|a, b| {
            b.is_64bit
                .cmp(&a.is_64bit)
                .then_with(|| b.version.major.cmp(&a.version.major))
                .then_with(|| b.version.minor.cmp(&a.version.minor))
                .then_with(|| b.version.patch.cmp(&a.version.patch))
        });

        environments
    }

    pub fn inspect_executable(path: &Path) -> Result<JavaEnvironment, String> {
        if !path.is_file() {
            return Err(format!("Файл не найден: {}", path.display()));
        }

        let mut cmd = Command::new(path);
        cmd.arg("-version")
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Не удалось выполнить '{}': {}", path.display(), e))?;

        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            match child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) => {
                    if Instant::now() >= deadline {
                        let _ = child.kill();
                        let _ = child.wait();
                        return Err(format!("Таймаут выполнения '{} -version'", path.display()));
                    }
                    std::thread::sleep(Duration::from_millis(25));
                }
                Err(e) => {
                    let _ = child.kill();
                    return Err(format!("Ошибка ожидания '{}': {}", path.display(), e));
                }
            }
        }

        let output = child
            .wait_with_output()
            .map_err(|e| format!("Не удалось прочитать вывод '{}': {}", path.display(), e))?;

        let stderr_str = String::from_utf8_lossy(&output.stderr);
        let stdout_str = String::from_utf8_lossy(&output.stdout);
        let combined_output = format!("{}\n{}", stderr_str, stdout_str);

        let (version, is_64bit, vendor) = Self::parse_version_output(&combined_output)?;

        Ok(JavaEnvironment {
            path: path.to_path_buf(),
            version,
            is_64bit,
            vendor,
            raw_output: combined_output.trim().to_string(),
        })
    }

    pub fn parse_version_output(output: &str) -> Result<(JavaVersion, bool, String), String> {
        let version_line = output
            .lines()
            .find(|line| line.contains("version \""))
            .ok_or_else(|| "Строка 'version \"' не найдена в выводе java -version".to_string())?;

        let start_quote = version_line
            .find('"')
            .ok_or_else(|| "Начальная кавычка версии не найдена".to_string())?;
        let end_quote = version_line[start_quote + 1..]
            .find('"')
            .ok_or_else(|| "Конечная кавычка версии не найдена".to_string())?;

        let raw_ver = &version_line[start_quote + 1..start_quote + 1 + end_quote];
        let version = Self::parse_version_string(raw_ver)?;

        let lower = output.to_lowercase();
        let is_64bit = lower.contains("64-bit")
            || lower.contains("x86_64")
            || lower.contains("amd64")
            || lower.contains("aarch64")
            || lower.contains("arm64");

        let vendor = Self::detect_vendor(output);

        Ok((version, is_64bit, vendor))
    }

    pub fn parse_version_string(raw: &str) -> Result<JavaVersion, String> {
        let full_string = raw.to_string();

        if raw.starts_with("1.") {
            let parts: Vec<&str> = raw.split('.').collect();
            if parts.len() >= 2 {
                let major = parts[1]
                    .parse::<u32>()
                    .map_err(|e| format!("Ошибка парсинга legacy мажорной версии: {}", e))?;

                let mut minor = 0;
                let mut patch = 0;
                let mut build = None;

                if parts.len() >= 3 {
                    let rest = parts[2];
                    if let Some(underscore_idx) = rest.find('_') {
                        minor = rest[..underscore_idx].parse::<u32>().unwrap_or(0);
                        let patch_and_build = &rest[underscore_idx + 1..];
                        if let Some(dash_idx) = patch_and_build.find('-') {
                            patch = patch_and_build[..dash_idx].parse::<u32>().unwrap_or(0);
                            build = Some(patch_and_build[dash_idx + 1..].to_string());
                        } else {
                            patch = patch_and_build.parse::<u32>().unwrap_or(0);
                        }
                    } else {
                        minor = rest.parse::<u32>().unwrap_or(0);
                    }
                }

                return Ok(JavaVersion {
                    major,
                    minor,
                    patch,
                    build,
                    full_string,
                });
            }
        }

        let cleaned = raw.trim_start_matches("jdk-");
        let mut main_part = cleaned;
        let mut build = None;

        if let Some(plus_idx) = cleaned.find('+') {
            main_part = &cleaned[..plus_idx];
            build = Some(cleaned[plus_idx + 1..].to_string());
        } else if let Some(dash_idx) = cleaned.find('-') {
            main_part = &cleaned[..dash_idx];
            build = Some(cleaned[dash_idx + 1..].to_string());
        }

        let parts: Vec<&str> = main_part.split('.').collect();
        let major = parts
            .first()
            .and_then(|s| s.parse::<u32>().ok())
            .ok_or_else(|| format!("Не удалось извлечь мажорную версию из '{}'", raw))?;

        let minor = parts.get(1).and_then(|s| s.parse::<u32>().ok()).unwrap_or(0);
        let patch = parts.get(2).and_then(|s| s.parse::<u32>().ok()).unwrap_or(0);

        Ok(JavaVersion {
            major,
            minor,
            patch,
            build,
            full_string,
        })
    }

    fn detect_vendor(output: &str) -> String {
        let lower = output.to_lowercase();
        if lower.contains("temurin") || lower.contains("adoptium") {
            "Eclipse Adoptium (Temurin)".to_string()
        } else if lower.contains("zulu") || lower.contains("azul") {
            "Azul Zulu".to_string()
        } else if lower.contains("bellsoft") || lower.contains("liberica") {
            "BellSoft Liberica".to_string()
        } else if lower.contains("microsoft") {
            "Microsoft Build of OpenJDK".to_string()
        } else if lower.contains("corretto") || lower.contains("amazon") {
            "Amazon Corretto".to_string()
        } else if lower.contains("semeru") || lower.contains("openj9") || lower.contains("ibm") {
            "IBM Semeru (OpenJ9)".to_string()
        } else if lower.contains("graalvm") {
            "GraalVM".to_string()
        } else if lower.contains("java(tm)") || lower.contains("oracle") {
            "Oracle Corporation".to_string()
        } else if lower.contains("openjdk") {
            "OpenJDK".to_string()
        } else {
            "Generic Java".to_string()
        }
    }

    fn resolve_java_binary(dir: &Path) -> Option<PathBuf> {
        let exe_name = if cfg!(windows) { "java.exe" } else { "java" };

        let direct = dir.join(exe_name);
        if direct.is_file() {
            return Some(direct);
        }

        let bin_sub = dir.join("bin").join(exe_name);
        if bin_sub.is_file() {
            return Some(bin_sub);
        }

        let jre_bin = dir.join("jre").join("bin").join(exe_name);
        if jre_bin.is_file() {
            return Some(jre_bin);
        }

        None
    }

    fn scan_standard_directories() -> Vec<PathBuf> {
        let mut results = Vec::new();
        let mut roots = Vec::new();

        if cfg!(windows) {
            roots.extend(vec![
                PathBuf::from(r"C:\Program Files\Java"),
                PathBuf::from(r"C:\Program Files\Eclipse Adoptium"),
                PathBuf::from(r"C:\Program Files\BellSoft"),
                PathBuf::from(r"C:\Program Files\Zulu"),
                PathBuf::from(r"C:\Program Files\Microsoft"),
                PathBuf::from(r"C:\Program Files\Amazon Corretto"),
                PathBuf::from(r"C:\Program Files\Semeru"),
                PathBuf::from(r"C:\Program Files (x86)\Java"),
                PathBuf::from(r"C:\Program Files (x86)\BellSoft"),
                PathBuf::from(r"C:\Program Files (x86)\Zulu"),
            ]);

            if let Ok(local_app_data) = env::var("LOCALAPPDATA") {
                roots.push(PathBuf::from(local_app_data).join("Programs").join("Eclipse Adoptium"));
            }
            if let Ok(user_profile) = env::var("USERPROFILE") {
                roots.push(PathBuf::from(user_profile).join(".jdks"));
            }
        } else {
            roots.extend(vec![
                PathBuf::from("/usr/lib/jvm"),
                PathBuf::from("/usr/java"),
                PathBuf::from("/Library/Java/JavaVirtualMachines"),
            ]);
            if let Ok(home) = env::var("HOME") {
                roots.push(PathBuf::from(home).join(".sdkman/candidates/java"));
            }
        }

        for root in roots {
            if !root.is_dir() {
                continue;
            }

            if let Some(exe) = Self::resolve_java_binary(&root) {
                results.push(exe);
            }

            if let Ok(entries) = std::fs::read_dir(&root) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.is_dir() {
                        if let Some(exe) = Self::resolve_java_binary(&path) {
                            results.push(exe);
                        }
                    }
                }
            }
        }

        results
    }

    #[cfg(windows)]
    fn scan_windows_registry() -> Vec<PathBuf> {
        use winreg::enums::{HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_32KEY, KEY_WOW64_64KEY};
        use winreg::RegKey;

        let mut found = Vec::new();

        let subkeys = [
            r"SOFTWARE\JavaSoft\Java Runtime Environment",
            r"SOFTWARE\JavaSoft\JDK",
            r"SOFTWARE\JavaSoft\Java Development Kit",
            r"SOFTWARE\Eclipse Adoptium\JDK",
            r"SOFTWARE\Eclipse Adoptium\JRE",
            r"SOFTWARE\BellSoft\Liberica JDK",
            r"SOFTWARE\Azul Systems\Zulu",
        ];

        fn walk_key(key: &RegKey, depth: u8, found: &mut Vec<PathBuf>) {
            if depth > 4 {
                return;
            }
            for param in ["JavaHome", "Path", "InstallationPath"] {
                if let Ok(val) = key.get_value::<String, _>(param) {
                    let trimmed = val.trim().trim_matches('"');
                    if !trimmed.is_empty() {
                        let dir = PathBuf::from(trimmed);
                        if let Some(exe) = JavaDetector::resolve_java_binary(&dir) {
                            found.push(exe);
                        }
                    }
                }
            }
            for sub_name in key.enum_keys().flatten() {
                if let Ok(sub_key) = key.open_subkey_with_flags(&sub_name, KEY_READ) {
                    walk_key(&sub_key, depth + 1, found);
                }
            }
        }

        let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
        for subkey in &subkeys {
            for view in [KEY_WOW64_64KEY, KEY_WOW64_32KEY] {
                if let Ok(root_key) = hklm.open_subkey_with_flags(subkey, KEY_READ | view) {
                    walk_key(&root_key, 0, &mut found);
                }
            }
        }

        found
    }
}

pub struct AikarFlags;

impl AikarFlags {
    pub fn generate(memory_gb: u32, java_major: u32) -> Vec<String> {
        let mem = memory_gb.max(1);
        let mut flags = Vec::new();

        flags.push(format!("-Xms{}G", mem));
        flags.push(format!("-Xmx{}G", mem));
        flags.push("-XX:+UseG1GC".to_string());
        flags.push("-XX:+ParallelRefProcEnabled".to_string());
        flags.push("-XX:MaxGCPauseMillis=200".to_string());
        flags.push("-XX:+UnlockExperimentalVMOptions".to_string());
        flags.push("-XX:+DisableExplicitGC".to_string());
        flags.push("-XX:+AlwaysPreTouch".to_string());

        if mem > 12 {
            flags.push("-XX:G1NewSizePercent=40".to_string());
            flags.push("-XX:G1MaxNewSizePercent=50".to_string());
            flags.push("-XX:G1ReservePercent=15".to_string());
            flags.push("-XX:InitiatingHeapOccupancyPercent=20".to_string());
        } else {
            flags.push("-XX:G1NewSizePercent=30".to_string());
            flags.push("-XX:G1MaxNewSizePercent=40".to_string());
            flags.push("-XX:G1ReservePercent=20".to_string());
            flags.push("-XX:InitiatingHeapOccupancyPercent=15".to_string());
        }

        flags.push("-XX:G1MixedGCCountTarget=4".to_string());
        flags.push("-XX:G1HeapWastePercent=5".to_string());
        flags.push("-XX:G1MixedGCLiveThresholdPercent=90".to_string());
        flags.push("-XX:G1RSetUpdatingPauseTimePercent=5".to_string());
        flags.push("-XX:SurvivorRatio=32".to_string());
        flags.push("-XX:+PerfDisableSharedMem".to_string());
        flags.push("-XX:MaxTenuringThreshold=1".to_string());
        flags.push("-XX:TargetSurvivorRatio=90".to_string());
        flags.push("-XX:+UseStringDeduplication".to_string());

        if java_major >= 17 {
            flags.push("-XX:G1SATBBufferEnqueueingThresholdPercent=17".to_string());
        }

        flags.push("-Dusing.aikars.flags=https://mcflags.emc.gs".to_string());
        flags.push("-Daikars.new.flags=true".to_string());

        flags
    }
}

pub fn generate_aikar_flags(memory_mb: u32, is_modern: bool) -> Vec<String> {
    let memory_gb = (memory_mb / 1024).max(1);
    let java_major = if is_modern { 17 } else { 8 };
    AikarFlags::generate(memory_gb, java_major)
}

