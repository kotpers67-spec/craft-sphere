//! CLI утилита `craft-sphere-cli` для прямого взаимодействия с движком CraftSphere.

use std::env;
use std::path::Path;
use std::process;

use craft_sphere_rust::backup;
use craft_sphere_rust::bot;
use craft_sphere_rust::byedpi;
use craft_sphere_rust::eula;
use craft_sphere_rust::java_detector;
use craft_sphere_rust::mod_inspector;
use craft_sphere_rust::perf_monitor;
use craft_sphere_rust::rcon::RconClient;
use craft_sphere_rust::scanner;
use craft_sphere_rust::security;
use craft_sphere_rust::tunnel;

fn print_usage() {
    eprintln!(
        r#"CraftSphere CLI — высокопроизводительная утилита администрирования Minecraft

ИСПОЛЬЗОВАНИЕ:
    craft-sphere-cli <COMMAND> [ARGS...]

КОМАНДЫ:
    scan <dir>                         Выполнить аудит папки сервера и вывести JSON метаданных
    rcon <host> <port> <pass> <cmd>    Отправить RCON команду на сервер Minecraft
    room-code                          Сгенерировать случайный код P2P комнаты (MINE-XXXX)
    byedpi-args <port> [ttl]           Вывести флаги запуска ciadpi (ByeDPI SOCKS5)
    probe-socks5 <host> <port> [ms]    Проверить доступность SOCKS5 прокси (RFC 1928 handshake)
    validate-path <path>               Проверить путь импорта на безопасность (Path Traversal)
    sanitize-jar <name>                Проверить и нормализовать имя JAR файла
    aikar-flags <memory_mb> [--modern] Сгенерировать флаги JVM Aikar's Flags
    eula-check <dir>                   Проверить принятие EULA (true/false)
    eula-accept <dir>                  Автоматически принять EULA (eula=true)
    mod-inspect <jar_path>             Инспектировать JAR плагина или мода
    backup-create <src> <dst>          Создать резервную копию сервера/мира
    perf <pid>                         Получить метрики процесса Minecraft (CPU%, RAM МБ)
    bot-spawn <host> <port> <name> <x> <y> <z> Запустить chunk loader бота для прогрузки чанка
    bot-list                           Показать список активных chunk loader ботов
    help, --help, -h                   Показать справку по командам

ПРИМЕРЫ:
    craft-sphere-cli scan "C:\Servers\Paper-1.20.4"
    craft-sphere-cli rcon 127.0.0.1 25575 secret "whitelist list"
    craft-sphere-cli room-code
    craft-sphere-cli byedpi-args 10808
"#
    );
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = env::args().collect();

    if args.len() < 2 {
        print_usage();
        process::exit(1);
    }

    let command = args[1].to_lowercase();

    match command.as_str() {
        "scan" => {
            if args.len() < 3 {
                eprintln!("Ошибка: укажите путь к директории сервера для сканирования.");
                process::exit(1);
            }
            let target_dir = &args[2];
            match scanner::scan_directory(target_dir) {
                Ok(info) => match serde_json::to_string_pretty(&info) {
                    Ok(json) => println!("{}", json),
                    Err(e) => {
                        eprintln!("Ошибка сериализации JSON: {}", e);
                        process::exit(1);
                    }
                },
                Err(err) => {
                    eprintln!("Ошибка сканирования директории: {}", err);
                    process::exit(1);
                }
            }
        }

        "rcon" => {
            if args.len() < 6 {
                eprintln!("Ошибка: недостаточно аргументов для rcon.");
                eprintln!("Использование: craft-sphere-cli rcon <host> <port> <pass> <command>");
                process::exit(1);
            }
            let host = &args[2];
            let port = match args[3].parse::<u16>() {
                Ok(p) => p,
                Err(_) => {
                    eprintln!("Ошибка: некорректный порт '{}'", args[3]);
                    process::exit(1);
                }
            };
            let pass = &args[4];
            let cmd = args[5..].join(" ");

            let client = RconClient::new(host, port, pass);
            match client.execute_command(&cmd).await {
                Ok(response) => {
                    if response.is_empty() {
                        println!("[OK] Команда выполнена успешно (пустой ответ)");
                    } else {
                        print!("{}", response);
                        if !response.ends_with('\n') {
                            println!();
                        }
                    }
                }
                Err(err) => {
                    eprintln!("Ошибка RCON: {}", err);
                    process::exit(1);
                }
            }
        }

        "room-code" => {
            let code = tunnel::generate_room_code_6();
            println!("{}", code);
        }

        "byedpi-args" => {
            let port = if args.len() >= 3 {
                args[2].parse::<u16>().unwrap_or(10808)
            } else {
                10808
            };
            let mut cfg = byedpi::ByeDpiConfig::default();
            cfg.port = port;
            if args.len() >= 4 {
                if let Ok(ttl) = args[3].parse::<u8>() {
                    cfg = cfg.with_ttl(ttl);
                }
            }
            let flags = byedpi::build_cli_arguments(&cfg);
            println!("{}", flags.join(" "));
        }

        "probe-socks5" => {
            let host = if args.len() >= 3 { &args[2] } else { "127.0.0.1" };
            let port = if args.len() >= 4 {
                args[3].parse::<u16>().unwrap_or(10808)
            } else {
                10808
            };
            let timeout_ms = if args.len() >= 5 {
                args[4].parse::<u64>().unwrap_or(3000)
            } else {
                3000
            };
            match byedpi::probe_socks5_handshake(host, port, timeout_ms).await {
                Ok(true) => {
                    println!("true");
                }
                _ => {
                    eprintln!("false");
                    process::exit(1);
                }
            }
        }

        "validate-path" => {
            if args.len() < 3 {
                eprintln!("Ошибка: укажите путь для валидации.");
                process::exit(1);
            }
            match security::validate_server_import_path(&args[2]) {
                Ok(canonical) => println!("{}", canonical),
                Err(err) => {
                    eprintln!("Ошибка валидации пути: {}", err);
                    process::exit(1);
                }
            }
        }

        "sanitize-jar" => {
            if args.len() < 3 {
                eprintln!("Ошибка: укажите имя JAR файла.");
                process::exit(1);
            }
            match security::sanitize_jar_filename(&args[2]) {
                Ok(sanitized) => println!("{}", sanitized),
                Err(err) => {
                    eprintln!("Ошибка: {}", err);
                    process::exit(1);
                }
            }
        }

        "aikar-flags" => {
            if args.len() < 3 {
                eprintln!("Ошибка: укажите объем памяти в мегабайтах.");
                process::exit(1);
            }
            let mem = args[2].parse::<u32>().unwrap_or(4096);
            let is_modern = args.iter().any(|a| a == "--modern" || a == "-m");
            let flags = java_detector::generate_aikar_flags(mem, is_modern);
            println!("{}", flags.join(" "));
        }

        "eula-check" => {
            if args.len() < 3 {
                eprintln!("Ошибка: укажите путь к директории сервера.");
                process::exit(1);
            }
            match eula::check_eula(Path::new(&args[2])) {
                Ok(status) => println!("{}", status),
                Err(err) => {
                    eprintln!("Ошибка EULA: {}", err);
                    process::exit(1);
                }
            }
        }

        "eula-accept" => {
            if args.len() < 3 {
                eprintln!("Ошибка: укажите путь к директории сервера.");
                process::exit(1);
            }
            match eula::accept_eula(Path::new(&args[2])) {
                Ok(()) => println!("[OK] EULA успешно принята (eula=true)"),
                Err(err) => {
                    eprintln!("Ошибка принятия EULA: {}", err);
                    process::exit(1);
                }
            }
        }

        "mod-inspect" => {
            if args.len() < 3 {
                eprintln!("Ошибка: укажите путь к JAR файлу.");
                process::exit(1);
            }
            match mod_inspector::inspect_jar_file(&args[2]) {
                Ok(info) => match serde_json::to_string_pretty(&info) {
                    Ok(json) => println!("{}", json),
                    Err(e) => eprintln!("Ошибка сериализации: {}", e),
                },
                Err(err) => {
                    eprintln!("Ошибка анализа JAR: {}", err);
                    process::exit(1);
                }
            }
        }

        "backup-create" => {
            if args.len() < 4 {
                eprintln!("Ошибка: укажите исходную папку и папку назначения для бэкапа.");
                process::exit(1);
            }
            let src = Path::new(&args[2]);
            let dst = Path::new(&args[3]);
            let opts = backup::BackupOptions::default();
            match backup::create_backup(src, dst, opts) {
                Ok(meta) => match serde_json::to_string_pretty(&meta) {
                    Ok(json) => println!("{}", json),
                    Err(e) => eprintln!("Ошибка сериализации: {}", e),
                },
                Err(err) => {
                    eprintln!("Ошибка создания бэкапа: {}", err);
                    process::exit(1);
                }
            }
        }

        "perf" => {
            if args.len() < 3 {
                eprintln!("Ошибка: укажите PID процесса.");
                process::exit(1);
            }
            let pid = match args[2].parse::<u32>() {
                Ok(p) => p,
                Err(_) => {
                    eprintln!("Ошибка: некорректный PID '{}'", args[2]);
                    process::exit(1);
                }
            };
            match perf_monitor::get_process_metrics(pid) {
                Ok(metrics) => match serde_json::to_string_pretty(&metrics) {
                    Ok(json) => println!("{}", json),
                    Err(e) => eprintln!("Ошибка сериализации: {}", e),
                },
                Err(err) => {
                    eprintln!("Ошибка получения метрик процесса: {}", err);
                    process::exit(1);
                }
            }
        }

        "bot-spawn" => {
            if args.len() < 8 {
                eprintln!("Ошибка: недостаточно аргументов для bot-spawn.");
                eprintln!("Использование: craft-sphere-cli bot-spawn <host> <port> <name> <x> <y> <z>");
                process::exit(1);
            }
            let host = args[2].clone();
            let port = match args[3].parse::<u16>() {
                Ok(p) => p,
                Err(_) => {
                    eprintln!("Ошибка: некорректный порт '{}'", args[3]);
                    process::exit(1);
                }
            };
            let name = args[4].clone();
            let x = match args[5].parse::<f64>() {
                Ok(v) => v,
                Err(_) => {
                    eprintln!("Ошибка: некорректная координата x '{}'", args[5]);
                    process::exit(1);
                }
            };
            let y = match args[6].parse::<f64>() {
                Ok(v) => v,
                Err(_) => {
                    eprintln!("Ошибка: некорректная координата y '{}'", args[6]);
                    process::exit(1);
                }
            };
            let z = match args[7].parse::<f64>() {
                Ok(v) => v,
                Err(_) => {
                    eprintln!("Ошибка: некорректная координата z '{}'", args[7]);
                    process::exit(1);
                }
            };

            let config = bot::MinecraftBotConfig {
                host,
                port,
                username: name,
                spawn_x: x,
                spawn_y: y,
                spawn_z: z,
                stay_online: true,
                protocol_version: 765,
            };

            match bot::GLOBAL_BOT_MANAGER.spawn_bot(config).await {
                Ok(bot_id) => {
                    println!("[OK] Minecraft Chunk Loader бот успешно запущен: {}", bot_id);
                }
                Err(err) => {
                    eprintln!("Ошибка запуска бота: {}", err);
                    process::exit(1);
                }
            }
        }

        "bot-list" => {
            let bots = bot::GLOBAL_BOT_MANAGER.list_bots().await;
            match serde_json::to_string_pretty(&bots) {
                Ok(json) => println!("{}", json),
                Err(err) => {
                    eprintln!("Ошибка сериализации списка ботов: {}", err);
                    process::exit(1);
                }
            }
        }

        "help" | "--help" | "-h" => {
            print_usage();
        }

        other => {
            eprintln!("Неизвестная команда: '{}'", other);
            print_usage();
            process::exit(1);
        }
    }
}
