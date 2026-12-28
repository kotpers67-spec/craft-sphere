use serde::{Deserialize, Serialize};
use std::fmt;
use std::fs::File;
use std::io::{Read, Seek};
use std::path::{Path, PathBuf};
use zip::ZipArchive;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ModKind {
    Plugin,
    FabricMod,
    ForgeMod,
    Unknown,
}

impl std::fmt::Display for ModKind {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ModKind::Plugin => write!(f, "Plugin"),
            ModKind::FabricMod => write!(f, "FabricMod"),
            ModKind::ForgeMod => write!(f, "ForgeMod"),
            ModKind::Unknown => write!(f, "Unknown"),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModOrPluginInfo {
    pub kind: ModKind,
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: Option<String>,
    pub authors: Vec<String>,
    pub file_name: String,
    pub file_size_bytes: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub api_version: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dependencies: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub entrypoints: Vec<String>,
}

#[derive(Debug)]
pub enum ModInspectorError {
    Io(std::io::Error),
    Zip(zip::result::ZipError),
    Json(serde_json::Error),
    Toml(toml::de::Error),
    DirectoryNotFound(PathBuf),
    InvalidJar(String),
}

impl std::fmt::Display for ModInspectorError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ModInspectorError::Io(e) => write!(f, "I/O error: {}", e),
            ModInspectorError::Zip(e) => write!(f, "ZIP read error: {}", e),
            ModInspectorError::Json(e) => write!(f, "JSON parse error: {}", e),
            ModInspectorError::Toml(e) => write!(f, "TOML parse error: {}", e),
            ModInspectorError::DirectoryNotFound(p) => {
                write!(f, "Directory not found: {}", p.display())
            }
            ModInspectorError::InvalidJar(msg) => write!(f, "Invalid JAR file: {}", msg),
        }
    }
}

impl std::error::Error for ModInspectorError {}

impl From<std::io::Error> for ModInspectorError {
    fn from(err: std::io::Error) -> Self {
        ModInspectorError::Io(err)
    }
}

impl From<zip::result::ZipError> for ModInspectorError {
    fn from(err: zip::result::ZipError) -> Self {
        ModInspectorError::Zip(err)
    }
}

impl From<serde_json::Error> for ModInspectorError {
    fn from(err: serde_json::Error) -> Self {
        ModInspectorError::Json(err)
    }
}

impl From<toml::de::Error> for ModInspectorError {
    fn from(err: toml::de::Error) -> Self {
        ModInspectorError::Toml(err)
    }
}

const MAX_METADATA_READ_SIZE: u64 = 10 * 1024 * 1024;

pub fn inspect_jar_file<P: AsRef<Path>>(path: P) -> Result<ModOrPluginInfo, ModInspectorError> {
    let path_ref = path.as_ref();
    let file = File::open(path_ref)?;
    let metadata = file.metadata()?;
    let file_size_bytes = metadata.len();
    let file_name = path_ref
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "unknown.jar".to_string());

    inspect_reader(file, file_name, file_size_bytes)
}

pub fn inspect_reader<R: Read + Seek>(
    reader: R,
    file_name: String,
    file_size_bytes: u64,
) -> Result<ModOrPluginInfo, ModInspectorError> {
    let mut archive = ZipArchive::new(reader)?;

    let mut paper_plugin_yml_entry = None;
    let mut plugin_yml_entry = None;
    let mut fabric_json_entry = None;
    let mut forge_toml_entry = None;

    for name in archive.file_names() {
        let normalized = name.replace('\\', "/").to_ascii_lowercase();
        if normalized == "paper-plugin.yml" {
            paper_plugin_yml_entry = Some(name.to_string());
            break; // наивысший приоритет — ранний выход
        } else if normalized == "plugin.yml" {
            plugin_yml_entry = Some(name.to_string());
        } else if normalized == "fabric.mod.json" && fabric_json_entry.is_none() {
            fabric_json_entry = Some(name.to_string());
        } else if (normalized == "meta-inf/mods.toml" || normalized == "meta-inf/neoforge.mods.toml")
            && forge_toml_entry.is_none()
        {
            forge_toml_entry = Some(name.to_string());
        }
    }

    if let Some(entry_name) = paper_plugin_yml_entry.or(plugin_yml_entry) {
        let content = read_entry_string(&mut archive, &entry_name)?;
        return parse_plugin_yml(&content, file_name, file_size_bytes);
    }

    if let Some(entry_name) = fabric_json_entry {
        let content = read_entry_string(&mut archive, &entry_name)?;
        return parse_fabric_mod_json(&content, file_name, file_size_bytes);
    }

    if let Some(entry_name) = forge_toml_entry {
        let content = read_entry_string(&mut archive, &entry_name)?;
        return parse_forge_mods_toml(&content, file_name, file_size_bytes);
    }

    let stem = Path::new(&file_name)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "unknown".to_string());

    Ok(ModOrPluginInfo {
        kind: ModKind::Unknown,
        id: stem.clone(),
        name: stem,
        version: "unknown".to_string(),
        description: None,
        authors: Vec::new(),
        file_name,
        file_size_bytes,
        api_version: None,
        dependencies: Vec::new(),
        entrypoints: Vec::new(),
    })
}

fn read_entry_string<R: Read + Seek>(
    archive: &mut ZipArchive<R>,
    name: &str,
) -> Result<String, ModInspectorError> {
    let entry = archive.by_name(name)?;
    let mut content = String::new();
    let mut limited = entry.take(MAX_METADATA_READ_SIZE);
    limited.read_to_string(&mut content)?;
    Ok(content)
}

fn parse_plugin_yml(
    content: &str,
    file_name: String,
    file_size_bytes: u64,
) -> Result<ModOrPluginInfo, ModInspectorError> {
    let mut name = None;
    let mut version = None;
    let mut api_version = None;
    let mut description = None;
    let mut authors = Vec::new();
    let mut dependencies = Vec::new();

    let mut current_list_key: Option<String> = None;
    let mut block_scalar_key: Option<String> = None;
    let mut block_scalar_style: char = '|'; // '|' (literal) or '>' (folded)
    let mut block_scalar_chomp: char = 'c'; // 'c' (clip), '-' (strip), '+' (keep)
    let mut block_scalar_indent: Option<usize> = None;
    let mut block_scalar_lines: Vec<String> = Vec::new();

    let flush_block_scalar = |key: &mut Option<String>,
                              style: char,
                              chomp: char,
                              lines: &mut Vec<String>,
                              description: &mut Option<String>| {
        if let Some(k) = key.take() {
            if k == "description" {
                let mut joined = if style == '>' {
                    let mut out = String::new();
                    for (i, line) in lines.iter().enumerate() {
                        if line.is_empty() {
                            out.push('\n');
                        } else {
                            if i > 0 && !out.ends_with('\n') {
                                out.push(' ');
                            }
                            out.push_str(line);
                        }
                    }
                    out
                } else {
                    lines.join("\n")
                };
                match chomp {
                    '-' => {
                        while joined.ends_with('\n') {
                            joined.pop();
                        }
                    }
                    '+' => {
                        if !lines.is_empty() && !joined.ends_with('\n') {
                            joined.push('\n');
                        }
                    }
                    _ => {
                        let trimmed_end = joined.trim_end_matches('\n').to_string();
                        joined = trimmed_end;
                    }
                }
                *description = Some(joined);
            }
            lines.clear();
        }
    };

    for raw_line in content.lines() {
        let indent = raw_line.len() - raw_line.trim_start().len();
        let trimmed = raw_line.trim();

        if block_scalar_key.is_some() {
            if trimmed.is_empty() {
                block_scalar_lines.push(String::new());
                continue;
            }
            if indent > 0 {
                let base_indent = *block_scalar_indent.get_or_insert(indent);
                let line_slice = if raw_line.len() >= base_indent {
                    &raw_line[base_indent..]
                } else {
                    trimmed
                };
                block_scalar_lines.push(line_slice.trim_end().to_string());
                continue;
            } else {
                flush_block_scalar(
                    &mut block_scalar_key,
                    block_scalar_style,
                    block_scalar_chomp,
                    &mut block_scalar_lines,
                    &mut description,
                );
                block_scalar_indent = None;
            }
        }

        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }

        if trimmed.starts_with("- ") {
            let item_val = clean_yaml_val(&trimmed[2..]);
            if !item_val.is_empty() {
                match current_list_key.as_deref() {
                    Some("authors") => {
                        if !authors.contains(&item_val) {
                            authors.push(item_val);
                        }
                    }
                    Some("depend") | Some("softdepend") => {
                        if !dependencies.contains(&item_val) {
                            dependencies.push(item_val);
                        }
                    }
                    _ => {}
                }
            }
            continue;
        }

        if indent == 0 {
            if let Some((k, v)) = trimmed.split_once(':') {
                let key = k.trim().to_ascii_lowercase();
                let val = v.trim();

                current_list_key = None;

                // Поддержка многострочных YAML block scalars: >, >-, >+, |, |-, |+
                if matches!(val, ">" | ">-" | ">+" | "|" | "|-" | "|+") {
                    block_scalar_key = Some(key);
                    block_scalar_style = val.chars().next().unwrap_or('|');
                    block_scalar_chomp = val.chars().nth(1).unwrap_or('c');
                    block_scalar_indent = None;
                    block_scalar_lines.clear();
                    continue;
                }

                match key.as_str() {
                    "name" => {
                        name = Some(clean_yaml_val(val));
                    }
                    "version" => {
                        version = Some(clean_yaml_val(val));
                    }
                    "api-version" => {
                        api_version = Some(clean_yaml_val(val));
                    }
                    "description" => {
                        description = Some(clean_yaml_val(val));
                    }
                    "author" => {
                        let a = clean_yaml_val(val);
                        if !a.is_empty() && !authors.contains(&a) {
                            authors.push(a);
                        }
                    }
                    "authors" => {
                        if val.starts_with('[') && val.ends_with(']') {
                            let parsed = parse_flow_sequence(val);
                            for item in parsed {
                                if !authors.contains(&item) {
                                    authors.push(item);
                                }
                            }
                        } else if val.is_empty() {
                            current_list_key = Some("authors".to_string());
                        } else {
                            let a = clean_yaml_val(val);
                            if !a.is_empty() && !authors.contains(&a) {
                                authors.push(a);
                            }
                        }
                    }
                    "depend" | "softdepend" => {
                        if val.starts_with('[') && val.ends_with(']') {
                            let parsed = parse_flow_sequence(val);
                            for item in parsed {
                                if !dependencies.contains(&item) {
                                    dependencies.push(item);
                                }
                            }
                        } else if val.is_empty() {
                            current_list_key = Some(key);
                        } else {
                            let d = clean_yaml_val(val);
                            if !d.is_empty() && !dependencies.contains(&d) {
                                dependencies.push(d);
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
    }

    flush_block_scalar(
        &mut block_scalar_key,
        block_scalar_style,
        block_scalar_chomp,
        &mut block_scalar_lines,
        &mut description,
    );

    let resolved_name = name.unwrap_or_else(|| {
        Path::new(&file_name)
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| "UnknownPlugin".to_string())
    });

    Ok(ModOrPluginInfo {
        kind: ModKind::Plugin,
        id: resolved_name.clone(),
        name: resolved_name,
        version: version.unwrap_or_else(|| "1.0.0".to_string()),
        description,
        authors,
        file_name,
        file_size_bytes,
        api_version,
        dependencies,
        entrypoints: Vec::new(),
    })
}

fn parse_fabric_mod_json(
    content: &str,
    file_name: String,
    file_size_bytes: u64,
) -> Result<ModOrPluginInfo, ModInspectorError> {
    let json: serde_json::Value = serde_json::from_str(content)?;

    let id = json
        .get("id")
        .and_then(|v| v.as_str())
        .map(String::from)
        .unwrap_or_else(|| {
            Path::new(&file_name)
                .file_stem()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| "unknown-fabric".to_string())
        });

    let name = json
        .get("name")
        .and_then(|v| v.as_str())
        .map(String::from)
        .unwrap_or_else(|| id.clone());

    let version = json
        .get("version")
        .map(|v| match v {
            serde_json::Value::String(s) => s.clone(),
            _ => v.to_string().trim_matches('"').to_string(),
        })
        .unwrap_or_else(|| "1.0.0".to_string());

    let description = json
        .get("description")
        .and_then(|v| v.as_str())
        .map(String::from);

    let mut authors = Vec::new();
    if let Some(authors_val) = json.get("authors") {
        match authors_val {
            serde_json::Value::Array(arr) => {
                for item in arr {
                    match item {
                        serde_json::Value::String(s) => {
                            if !s.trim().is_empty() {
                                authors.push(s.trim().to_string());
                            }
                        }
                        serde_json::Value::Object(obj) => {
                            if let Some(n) = obj.get("name").and_then(|n| n.as_str()) {
                                if !n.trim().is_empty() {
                                    authors.push(n.trim().to_string());
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
            serde_json::Value::String(s) => {
                if !s.trim().is_empty() {
                    authors.push(s.trim().to_string());
                }
            }
            _ => {}
        }
    }

    let mut entrypoints = Vec::new();
    if let Some(ep_val) = json.get("entrypoints") {
        if let Some(ep_obj) = ep_val.as_object() {
            for (key, val) in ep_obj {
                match val {
                    serde_json::Value::Array(arr) => {
                        for item in arr {
                            if let Some(cls) = item.as_str() {
                                entrypoints.push(format!("{}: {}", key, cls));
                            } else if let Some(cls) = item.get("value").and_then(|v| v.as_str()) {
                                entrypoints.push(format!("{}: {}", key, cls));
                            }
                        }
                    }
                    serde_json::Value::String(cls) => {
                        entrypoints.push(format!("{}: {}", key, cls));
                    }
                    serde_json::Value::Object(obj) => {
                        if let Some(cls) = obj.get("value").and_then(|v| v.as_str()) {
                            entrypoints.push(format!("{}: {}", key, cls));
                        }
                    }
                    _ => {}
                }
            }
        }
    }

    let mut dependencies = Vec::new();
    if let Some(deps_val) = json.get("depends").and_then(|v| v.as_object()) {
        for (dep_id, dep_ver) in deps_val {
            if let Some(ver_str) = dep_ver.as_str() {
                dependencies.push(format!("{} ({})", dep_id, ver_str));
            } else {
                dependencies.push(dep_id.clone());
            }
        }
    }

    Ok(ModOrPluginInfo {
        kind: ModKind::FabricMod,
        id,
        name,
        version,
        description,
        authors,
        file_name,
        file_size_bytes,
        api_version: None,
        dependencies,
        entrypoints,
    })
}

fn parse_forge_mods_toml(
    content: &str,
    file_name: String,
    file_size_bytes: u64,
) -> Result<ModOrPluginInfo, ModInspectorError> {
    let toml_val: toml::Value = toml::from_str(content)?;

    let mut id = None;
    let mut name = None;
    let mut version = None;
    let mut description = None;
    let mut authors = Vec::new();

    if let Some(mods_arr) = toml_val.get("mods").and_then(|v| v.as_array()) {
        if let Some(first_mod) = mods_arr.first().and_then(|v| v.as_table()) {
            if let Some(mod_id) = first_mod.get("modId").and_then(|v| v.as_str()) {
                id = Some(mod_id.to_string());
            } else if let Some(mod_id) = first_mod.get("modid").and_then(|v| v.as_str()) {
                id = Some(mod_id.to_string());
            }

            if let Some(display_name) = first_mod.get("displayName").and_then(|v| v.as_str()) {
                name = Some(display_name.to_string());
            }

            if let Some(ver) = first_mod.get("version").and_then(|v| v.as_str()) {
                version = Some(ver.to_string());
            }

            if let Some(desc) = first_mod.get("description").and_then(|v| v.as_str()) {
                description = Some(desc.trim().to_string());
            }

            if let Some(authors_str) = first_mod.get("authors").and_then(|v| v.as_str()) {
                for a in authors_str.split([',', ';']) {
                    let cleaned = a.trim();
                    if !cleaned.is_empty() {
                        authors.push(cleaned.to_string());
                    }
                }
            }
        }
    }

    if id.is_none() {
        if let Some(root_id) = toml_val.get("modId").and_then(|v| v.as_str()) {
            id = Some(root_id.to_string());
        }
    }

    let resolved_id = id.unwrap_or_else(|| {
        Path::new(&file_name)
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| "unknown-forge".to_string())
    });

    let resolved_name = name.unwrap_or_else(|| resolved_id.clone());

    let mut dependencies = Vec::new();
    if let Some(deps_table) = toml_val.get("dependencies").and_then(|v| v.as_table()) {
        for (_target_mod, dep_list) in deps_table {
            if let Some(dep_arr) = dep_list.as_array() {
                for dep in dep_arr {
                    if let Some(dep_mod_id) = dep.get("modId").and_then(|v| v.as_str()) {
                        if let Some(range) = dep.get("versionRange").and_then(|v| v.as_str()) {
                            dependencies.push(format!("{} ({})", dep_mod_id, range));
                        } else {
                            dependencies.push(dep_mod_id.to_string());
                        }
                    }
                }
            }
        }
    }

    Ok(ModOrPluginInfo {
        kind: ModKind::ForgeMod,
        id: resolved_id,
        name: resolved_name,
        version: version.unwrap_or_else(|| "1.0.0".to_string()),
        description,
        authors,
        file_name,
        file_size_bytes,
        api_version: None,
        dependencies,
        entrypoints: Vec::new(),
    })
}

pub fn scan_directory<P: AsRef<Path>>(dir_path: P) -> Result<Vec<ModOrPluginInfo>, ModInspectorError> {
    let p = dir_path.as_ref();
    if !p.exists() || !p.is_dir() {
        return Err(ModInspectorError::DirectoryNotFound(p.to_path_buf()));
    }

    let mut results = Vec::new();
    let entries = std::fs::read_dir(p)?;

    for entry in entries {
        let entry = entry?;
        let path = entry.path();

        if path.is_file() {
            let is_jar = path
                .extension()
                .and_then(|ext| ext.to_str())
                .map(|ext| ext.eq_ignore_ascii_case("jar"))
                .unwrap_or(false);

            if is_jar {
                match inspect_jar_file(&path) {
                    Ok(info) => results.push(info),
                    Err(_) => {
                        let file_name = path
                            .file_name()
                            .map(|n| n.to_string_lossy().to_string())
                            .unwrap_or_else(|| "corrupted.jar".to_string());
                        let file_size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
                        let stem = path
                            .file_stem()
                            .map(|s| s.to_string_lossy().to_string())
                            .unwrap_or_else(|| "corrupted".to_string());

                        results.push(ModOrPluginInfo {
                            kind: ModKind::Unknown,
                            id: stem.clone(),
                            name: stem,
                            version: "unknown".to_string(),
                            description: Some("Failed to inspect corrupted or invalid JAR".to_string()),
                            authors: Vec::new(),
                            file_name,
                            file_size_bytes,
                            api_version: None,
                            dependencies: Vec::new(),
                            entrypoints: Vec::new(),
                        });
                    }
                }
            }
        }
    }

    results.sort_by(|a, b| a.file_name.cmp(&b.file_name));
    Ok(results)
}

fn clean_yaml_val(val: &str) -> String {
    let s = val.trim();
    if (s.starts_with('\'') && s.ends_with('\'')) || (s.starts_with('"') && s.ends_with('"')) {
        if s.len() >= 2 {
            return s[1..s.len() - 1].trim().to_string();
        }
    }
    s.to_string()
}

fn parse_flow_sequence(seq: &str) -> Vec<String> {
    let inner = seq.trim().trim_start_matches('[').trim_end_matches(']');
    inner
        .split(',')
        .map(|item| clean_yaml_val(item))
        .filter(|item| !item.is_empty())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_plugin_yml() {
        let yml = r#"
name: EssentialsX
version: 2.20.1
author: Zenexer
description: Essential commands for servers
depend: [Vault]
"#;
        let info = parse_plugin_yml(yml, "EssentialsX.jar".to_string(), 1024).unwrap();
        assert_eq!(info.kind, ModKind::Plugin);
        assert_eq!(info.name, "EssentialsX");
        assert_eq!(info.version, "2.20.1");
        assert_eq!(info.authors, vec!["Zenexer"]);
        assert!(info.dependencies.contains(&"Vault".to_string()));
    }

    #[test]
    fn test_parse_fabric_json() {
        let json = r#"{
    "schemaVersion": 1,
    "id": "fabric-api",
    "version": "0.91.0",
    "name": "Fabric API",
    "description": "Core API for Fabric",
    "authors": ["FabricMC"],
    "depends": {
        "fabricloader": ">=0.15.0"
    }
}"#;
        let info = parse_fabric_mod_json(json, "fabric-api.jar".to_string(), 2048).unwrap();
        assert_eq!(info.kind, ModKind::FabricMod);
        assert_eq!(info.id, "fabric-api");
        assert_eq!(info.version, "0.91.0");
        assert!(info.dependencies.iter().any(|d| d.contains("fabricloader")));
    }

    #[test]
    fn test_parse_forge_toml() {
        let toml = r#"
modLoader="javafml"
loaderVersion="[47,)"
[[mods]]
modId="jei"
version="15.2.0.27"
displayName="Just Enough Items"
authors="mezz"
description="JEI item and recipe viewer"
"#;
        let info = parse_forge_mods_toml(toml, "jei.jar".to_string(), 4096).unwrap();
        assert_eq!(info.kind, ModKind::ForgeMod);
        assert_eq!(info.id, "jei");
        assert_eq!(info.name, "Just Enough Items");
        assert_eq!(info.version, "15.2.0.27");
        assert_eq!(info.authors, vec!["mezz"]);
    }

    #[test]
    fn test_parse_plugin_yml_multiline_and_paper_priority() {
        let folded = "name: Demo\nversion: 1.0\ndescription: >-\n  First line\n  second line\nauthors:\n  - Alice\n";
        let info = parse_plugin_yml(folded, "Demo.jar".to_string(), 10).unwrap();
        assert_eq!(info.description.as_deref(), Some("First line second line"));
        assert_eq!(info.authors, vec!["Alice"]);

        let literal = "name: Demo2\nversion: 2.0\ndescription: |\n  Line A\n  Line B\n";
        let info2 = parse_plugin_yml(literal, "Demo2.jar".to_string(), 10).unwrap();
        assert_eq!(info2.description.as_deref(), Some("Line A\nLine B"));

        // Проверяем приоритет paper-plugin.yml даже если он идёт раньше plugin.yml в ZIP
        use std::io::{Cursor, Write};
        use zip::write::SimpleFileOptions;
        let mut buf = Cursor::new(Vec::new());
        {
            let mut zw = zip::ZipWriter::new(&mut buf);
            zw.start_file("paper-plugin.yml", SimpleFileOptions::default()).unwrap();
            zw.write_all(b"name: PaperWinner\nversion: 9.9.9\n").unwrap();
            zw.start_file("plugin.yml", SimpleFileOptions::default()).unwrap();
            zw.write_all(b"name: BukkitFallback\nversion: 0.0.1\n").unwrap();
            zw.finish().unwrap();
        }
        buf.set_position(0);
        let picked = inspect_reader(buf, "test.jar".to_string(), 100).unwrap();
        assert_eq!(picked.name, "PaperWinner");
        assert_eq!(picked.version, "9.9.9");
    }
}
