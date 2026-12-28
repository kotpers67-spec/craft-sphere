//! CraftSphere Rust Core — высокопроизводительное ядро для управления серверами Minecraft.
//! Предоставляет N-API функции для Fastify / Node.js и экспортирует внутренние модули.

#[macro_use]
extern crate napi_derive;

pub mod backup;
pub mod bot;
pub mod byedpi;
pub mod eula;
pub mod java_detector;
pub mod log_parser;
pub mod mod_inspector;
pub mod perf_monitor;
pub mod profile;
pub mod properties;
pub mod rcon;
pub mod scanner;
pub mod security;
pub mod tunnel;

pub use perf_monitor::{
    parse_mspt_from_log_line, parse_overload_from_log_line, parse_tps_from_log_line,
    TickWindowTracker,
};

fn validate_tcp_port(port: u32) -> napi::Result<u16> {
    if !(1..=65535).contains(&port) {
        return Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!("Некорректный порт {port}: ожидается значение в диапазоне 1..=65535"),
        ));
    }
    Ok(port as u16)
}

fn json_err(e: serde_json::Error) -> napi::Error {
    napi::Error::new(napi::Status::GenericFailure, format!("Serialization error: {e}"))
}

// ============================================================================
// RCON & Network
// ============================================================================

/// Выполняет команду на сервере Minecraft через протокол RCON
#[napi]
pub async fn rcon_execute(
    host: String,
    port: u32,
    pass: String,
    command: String,
) -> napi::Result<String> {
    let valid_port = validate_tcp_port(port)?;
    let client = rcon::RconClient::new(host, valid_port, pass);
    client
        .execute_command(&command)
        .await
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
}

/// Проверка доступности локального SOCKS5 прокси (например, ByeDPI / ciadpi)
#[napi]
pub async fn probe_socks5(ip: String, port: u32, timeout_ms: u32) -> napi::Result<bool> {
    let valid_port = validate_tcp_port(port)?;
    byedpi::probe_socks5_handshake(&ip, valid_port, timeout_ms as u64)
        .await
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
}

// ============================================================================
// Scanner, Security, EULA, Mods, Backup
// ============================================================================

/// Высокоскоростное сканирование директории Minecraft-сервера.
/// Возвращает JSON со структурой `scanner::ServerInfo`.
#[napi]
pub fn scan_server_dir(target_dir: String) -> napi::Result<String> {
    let info = scanner::scan_directory(&target_dir)
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))?;
    serde_json::to_string(&info).map_err(json_err)
}

/// Валидация абсолютного пути импорта сервера с защитой от Path Traversal,
/// symlink/junction и системных каталогов Windows.
#[napi]
pub fn validate_import_path(target_path: String) -> napi::Result<String> {
    security::validate_server_import_path(&target_path)
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
}

/// Санитизация имени JAR-файла ядра сервера
#[napi]
pub fn sanitize_jar_name(name: String) -> napi::Result<String> {
    security::sanitize_jar_filename(&name)
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
}

/// Проверка статуса принятия EULA
#[napi]
pub fn check_eula_napi(server_dir: String) -> napi::Result<String> {
    let status = eula::check_eula(std::path::Path::new(&server_dir))
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))?;
    Ok(status.to_string())
}

/// Автоматическое принятие EULA (eula=true)
#[napi]
pub fn accept_eula_napi(server_dir: String) -> napi::Result<bool> {
    eula::accept_eula(std::path::Path::new(&server_dir))
        .map(|_| true)
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
}

/// Инспекция JAR файла плагина или мода без распаковки
#[napi]
pub fn inspect_mod_jar_napi(jar_path: String) -> napi::Result<String> {
    let info = mod_inspector::inspect_jar_file(&jar_path)
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))?;
    serde_json::to_string(&info).map_err(json_err)
}

/// Асинхронное создание ZIP-бэкапа сервера (`full`, `world_only`, `configs_only`).
/// `options_json` (опционально): `{ backupType?, excludeBackupsDir?, customName?, customExclusions? }`.
#[napi]
pub async fn create_backup_napi(
    source_dir: String,
    destination_dir: String,
    options_json: Option<String>,
) -> napi::Result<String> {
    let opts_input: backup::BackupOptionsInput = match options_json.as_deref() {
        Some(raw) if !raw.trim().is_empty() => serde_json::from_str(raw)
            .map_err(|e| napi::Error::new(napi::Status::InvalidArg, format!("JSON options error: {e}")))?,
        _ => backup::BackupOptionsInput::default(),
    };
    let opts = opts_input.into_options();

    let meta = tokio::task::spawn_blocking(move || {
        backup::create_backup(
            std::path::Path::new(&source_dir),
            std::path::Path::new(&destination_dir),
            opts,
        )
    })
    .await
    .map_err(|e| napi::Error::new(napi::Status::GenericFailure, format!("Backup task join error: {e}")))?
    .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))?;

    serde_json::to_string(&meta).map_err(json_err)
}

// ============================================================================
// Tunnel Codes & ZeroTier
// ============================================================================

/// Генерация защищенного от опечаток кода комнаты в формате MINE-XXXX
#[napi]
pub fn generate_room_code_napi() -> String {
    tunnel::generate_room_code()
}

/// Генерация 6-значного уникального кода комнаты [A-Z0-9]{6}
#[napi]
pub fn generate_room_code_6_napi() -> String {
    tunnel::generate_room_code_6()
}

/// Валидация формата кода комнаты (поддерживает как MINE-XXXX, так и 6-значный [A-Z0-9]{6})
#[napi]
pub fn validate_room_code_napi(code: String) -> bool {
    tunnel::validate_room_code(&code)
}

/// Валидация строго 6-значного кода комнаты [A-Z0-9]{6}
#[napi]
pub fn validate_room_code_6_napi(code: String) -> bool {
    tunnel::validate_room_code_6(&code)
}

/// Валидация 16-значного шестнадцатеричного идентификатора сети ZeroTier
#[napi]
pub fn validate_zerotier_id_napi(network_id: String) -> bool {
    tunnel::validate_zerotier_network_id(&network_id)
}

// ============================================================================
// Java Detector & JVM Flags
// ============================================================================

/// Генерация оптимизированных флагов запуска JVM (Aikar's Flags)
#[napi]
pub fn get_aikar_flags(memory_mb: u32, is_modern: bool) -> Vec<String> {
    java_detector::generate_aikar_flags(memory_mb, is_modern)
}

/// Поиск всех установленных Java/JDK сред через ENV, PATH, Windows Registry (`winreg`) и стандартные папки.
#[napi]
pub async fn detect_java_installations_napi() -> napi::Result<String> {
    let envs = tokio::task::spawn_blocking(java_detector::JavaDetector::detect_all)
        .await
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, format!("Java detector join error: {e}")))?;
    serde_json::to_string(&envs).map_err(json_err)
}

// ============================================================================
// Properties & Profile
// ============================================================================

/// Парсинг `server.properties` в JSON-объект ключ→значение (с поддержкой `\uXXXX`, суррогатов и переносов)
#[napi]
pub fn parse_properties_napi(content: String) -> napi::Result<String> {
    let props = properties::JavaProperties::parse(&content)
        .map_err(|e| napi::Error::new(napi::Status::InvalidArg, e.to_string()))?;
    serde_json::to_string(&props.to_map()).map_err(json_err)
}

/// Обновление `server.properties` с сохранением комментариев, пустых строк и порядка ключей
#[napi]
pub fn update_properties_napi(content: String, updates_json: String) -> napi::Result<String> {
    let mut props = properties::JavaProperties::parse(&content)
        .map_err(|e| napi::Error::new(napi::Status::InvalidArg, e.to_string()))?;
    let updates: std::collections::BTreeMap<String, String> = serde_json::from_str(&updates_json)
        .map_err(|e| napi::Error::new(napi::Status::InvalidArg, format!("JSON updates error: {e}")))?;
    for (k, v) in updates {
        props.set(&k, &v);
    }
    Ok(props.serialize())
}

/// Загрузка и валидация `craftsphere-server.json` по пути к файлу или директории сервера
#[napi]
pub fn load_profile_napi(target_path: String) -> napi::Result<String> {
    let p = std::path::Path::new(&target_path);
    let profile = if p.is_dir() {
        profile::ServerProfile::load_from_dir(p)
    } else {
        profile::ServerProfile::load_from_file(p)
    }
    .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))?;
    serde_json::to_string(&profile).map_err(json_err)
}

/// Атомарное сохранение `craftsphere-server.json` по пути к файлу или директории сервера
#[napi]
pub fn save_profile_napi(target_path: String, profile_json: String) -> napi::Result<String> {
    let mut prof: profile::ServerProfile = serde_json::from_str(&profile_json)
        .map_err(|e| napi::Error::new(napi::Status::InvalidArg, format!("JSON profile error: {e}")))?;
    let p = std::path::Path::new(&target_path);
    if p.is_dir() || target_path.ends_with('/') || target_path.ends_with('\\') {
        prof.save_to_dir(p)
    } else {
        prof.save_to_file(p)
    }
    .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))?;
    serde_json::to_string(&prof).map_err(json_err)
}

// ============================================================================
// Performance Monitor & Log Parser
// ============================================================================

/// Опрос системных метрик процесса Minecraft по PID (реальный CPU% дельтой + RAM + uptime)
#[napi]
pub fn get_process_metrics_napi(pid: u32) -> napi::Result<String> {
    let metrics = perf_monitor::get_process_metrics(pid)
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))?;
    serde_json::to_string(&metrics).map_err(json_err)
}

/// Расчет TPS по значению среднего времени тика (MSPT)
#[napi]
pub fn calculate_tps_from_mspt_napi(mspt: f64) -> f64 {
    perf_monitor::calculate_tps_from_mspt(mspt)
}

/// Извлечение TPS (1m/5m/15m) из строки лога Minecraft
#[napi]
pub fn parse_tps_from_log_line_napi(line: String) -> napi::Result<Option<String>> {
    match perf_monitor::parse_tps_from_log_line(&line) {
        Some(sample) => Ok(Some(serde_json::to_string(&sample).map_err(json_err)?)),
        None => Ok(None),
    }
}

/// Извлечение MSPT (avg/min/max) из строки лога Minecraft
#[napi]
pub fn parse_mspt_from_log_line_napi(line: String) -> napi::Result<Option<String>> {
    match perf_monitor::parse_mspt_from_log_line(&line) {
        Some(sample) => Ok(Some(serde_json::to_string(&sample).map_err(json_err)?)),
        None => Ok(None),
    }
}

/// Извлечение предупреждения о перегрузке ("Can't keep up!") из строки лога Minecraft
#[napi]
pub fn parse_overload_from_log_line_napi(line: String) -> napi::Result<Option<String>> {
    match perf_monitor::parse_overload_from_log_line(&line) {
        Some(warn) => Ok(Some(serde_json::to_string(&warn).map_err(json_err)?)),
        None => Ok(None),
    }
}

/// Парсинг одной строки лога сервера Minecraft (уровень, поток, событие)
#[napi]
pub fn parse_log_line_napi(line: String) -> napi::Result<String> {
    let entry = log_parser::LogParser::parse_single_line(&line);
    serde_json::to_string(&entry).map_err(json_err)
}

/// Скользящее окно тиков MSPT/TPS (N-API класс `TickWindowTracker`)
#[napi(js_name = "TickWindowTracker")]
pub struct JsTickWindowTracker {
    inner: perf_monitor::TickWindowTracker,
}

#[napi]
impl JsTickWindowTracker {
    #[napi(constructor)]
    pub fn new(capacity: Option<u32>) -> Self {
        Self {
            inner: perf_monitor::TickWindowTracker::new(capacity.unwrap_or(100) as usize),
        }
    }

    #[napi]
    pub fn record_tick(&mut self, mspt: f64) {
        self.inner.record_tick(mspt);
    }

    #[napi]
    pub fn count(&self) -> u32 {
        self.inner.count() as u32
    }

    #[napi]
    pub fn average_mspt(&self) -> f64 {
        self.inner.average_mspt()
    }

    #[napi]
    pub fn min_mspt(&self) -> f64 {
        self.inner.min_mspt()
    }

    #[napi]
    pub fn max_mspt(&self) -> f64 {
        self.inner.max_mspt()
    }

    #[napi]
    pub fn current_tps(&self) -> f64 {
        self.inner.current_tps()
    }

    #[napi]
    pub fn tick_health_percent(&self) -> f64 {
        self.inner.tick_health_percent()
    }
}

// ============================================================================
// Minecraft Bot Engine
// ============================================================================

/// Запуск Minecraft бота (offline-mode + online-mode с accessToken/selectedProfile)
#[napi]
pub async fn bot_spawn_napi(config_json: String) -> napi::Result<String> {
    let config: bot::MinecraftBotConfig = serde_json::from_str(&config_json)
        .map_err(|e| napi::Error::new(napi::Status::InvalidArg, format!("JSON config error: {e}")))?;
    validate_tcp_port(config.port as u32)?;

    bot::GLOBAL_BOT_MANAGER
        .spawn_bot(config)
        .await
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
}

/// Телепортация бота на новые координаты
#[napi]
pub async fn bot_teleport_napi(bot_id: String, x: f64, y: f64, z: f64) -> napi::Result<()> {
    bot::GLOBAL_BOT_MANAGER
        .teleport_bot(&bot_id, x, y, z)
        .await
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
}

/// Отправка сообщения в чат или команды (если начинается с `/`)
#[napi]
pub async fn bot_send_chat_napi(bot_id: String, message: String) -> napi::Result<()> {
    bot::GLOBAL_BOT_MANAGER
        .send_chat(&bot_id, &message)
        .await
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
}

/// Плавное относительное перемещение бота `(dx, dy, dz)` с опциональными углами взгляда
#[napi]
pub async fn bot_move_napi(
    bot_id: String,
    dx: f64,
    dy: f64,
    dz: f64,
    yaw: Option<f64>,
    pitch: Option<f64>,
) -> napi::Result<()> {
    bot::GLOBAL_BOT_MANAGER
        .move_bot(
            &bot_id,
            dx,
            dy,
            dz,
            yaw.map(|v| v as f32),
            pitch.map(|v| v as f32),
        )
        .await
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
}

/// Получение списка активных ботов и их статусов в формате JSON
#[napi]
pub async fn bot_list_napi() -> napi::Result<String> {
    let bots = bot::GLOBAL_BOT_MANAGER.list_bots().await;
    serde_json::to_string(&bots).map_err(json_err)
}

/// Получение детального состояния одного бота в формате JSON
#[napi]
pub async fn bot_get_state_napi(bot_id: String) -> napi::Result<String> {
    let state = bot::GLOBAL_BOT_MANAGER
        .get_bot_state(&bot_id)
        .await
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))?;
    serde_json::to_string(&state).map_err(json_err)
}

/// Остановка и удаление бота
#[napi]
pub async fn bot_stop_napi(bot_id: String) -> napi::Result<()> {
    bot::GLOBAL_BOT_MANAGER
        .stop_bot(&bot_id)
        .await
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
}
