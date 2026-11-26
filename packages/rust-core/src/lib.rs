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

fn validate_tcp_port(port: u32) -> napi::Result<u16> {
    if !(1..=65535).contains(&port) {
        return Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!("Некорректный порт {port}: ожидается значение в диапазоне 1..=65535"),
        ));
    }
    Ok(port as u16)
}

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
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e))
}

/// Высокоскоростное сканирование директории Minecraft-сервера.
/// Возвращает сериализованный JSON со структурой ScannedServerInfo.
#[napi]
pub fn scan_server_dir(target_dir: String) -> napi::Result<String> {
    let info = scanner::scan_directory(&target_dir)
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e))?;

    serde_json::to_string(&info)
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, format!("Serialization error: {e}")))
}

/// Валидация абсолютного пути импорта сервера с защитой от Path Traversal и системных каталогов
#[napi]
pub fn validate_import_path(target_path: String) -> napi::Result<String> {
    security::validate_server_import_path(&target_path)
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e))
}

/// Санитизация имени JAR-файла ядра сервера
#[napi]
pub fn sanitize_jar_name(name: String) -> napi::Result<String> {
    security::sanitize_jar_filename(&name)
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e))
}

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

/// Проверка доступности локального SOCKS5 прокси (например, ByeDPI / ciadpi)
#[napi]
pub async fn probe_socks5(ip: String, port: u32, timeout_ms: u32) -> napi::Result<bool> {
    let valid_port = validate_tcp_port(port)?;
    byedpi::probe_socks5_handshake(&ip, valid_port, timeout_ms as u64)
        .await
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e))
}

/// Генерация оптимизированных флагов запуска JVM (Aikar's Flags)
#[napi]
pub fn get_aikar_flags(memory_mb: u32, is_modern: bool) -> Vec<String> {
    java_detector::generate_aikar_flags(memory_mb, is_modern)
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

/// Опрос системных метрик процесса Minecraft по PID через Windows API
#[napi]
pub fn get_process_metrics_napi(pid: u32) -> napi::Result<String> {
    let metrics = perf_monitor::get_process_metrics(pid)
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))?;
    serde_json::to_string(&metrics)
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, format!("Serialization error: {e}")))
}

/// Расчет TPS по значению среднего времени тика (MSPT)
#[napi]
pub fn calculate_tps_from_mspt_napi(mspt: f64) -> f64 {
    perf_monitor::calculate_tps_from_mspt(mspt)
}

/// Инспекция JAR файла плагина или мода без распаковки
#[napi]
pub fn inspect_mod_jar_napi(jar_path: String) -> napi::Result<String> {
    let info = mod_inspector::inspect_jar_file(&jar_path)
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))?;
    serde_json::to_string(&info)
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, format!("Serialization error: {e}")))
}

/// Запуск высокопроизводительного Minecraft Chunk-Loader бота
#[napi]
pub async fn bot_spawn_napi(config_json: String) -> napi::Result<String> {
    let config: bot::MinecraftBotConfig = serde_json::from_str(&config_json)
        .map_err(|e| napi::Error::new(napi::Status::InvalidArg, format!("JSON config error: {e}")))?;

    bot::GLOBAL_BOT_MANAGER
        .spawn_bot(config)
        .await
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
}

/// Телепортация бота на новые координаты прогрузки чанка
#[napi]
pub async fn bot_teleport_napi(bot_id: String, x: f64, y: f64, z: f64) -> napi::Result<()> {
    bot::GLOBAL_BOT_MANAGER
        .teleport_bot(&bot_id, x, y, z)
        .await
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
}

/// Получение списка активных ботов и их координат/статусов в формате JSON
#[napi]
pub async fn bot_list_napi() -> napi::Result<String> {
    let bots = bot::GLOBAL_BOT_MANAGER.list_bots().await;
    serde_json::to_string(&bots)
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, format!("Serialization error: {e}")))
}

/// Остановка и удаление бота
#[napi]
pub async fn bot_stop_napi(bot_id: String) -> napi::Result<()> {
    bot::GLOBAL_BOT_MANAGER
        .stop_bot(&bot_id)
        .await
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
}
