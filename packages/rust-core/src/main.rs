//! CLI утилита `craft-sphere-cli` для прямого взаимодействия с движком CraftSphere.

use std::env;
use std::io::{self, Read};
use std::path::Path;
use std::process;
use std::str::FromStr;

use craft_sphere_rust::backup;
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
        r#"CraftSphere CLI v1.5.0 — утилита администрирования Minecraft

ИСПОЛЬЗОВАНИЕ:
    craft-sphere-cli <COMMAND> [ARGS...]

КОМАНДЫ:
    scan <dir>                         Выполнить аудит папки сервера и вывести JSON метаданных
    rcon <host> <port> --stdin-password <cmd...>
                                       Отправить RCON команду (пароль читается из stdin)
    rcon <host> <port> <cmd...>        Отправить RCON команду (пароль из env CRAFTSPHERE_RCON_PASSWORD)
    room-code [--mine]                 Сгенерировать код P2P комнаты (по умолчанию 6 символов [A-Z0-9], с --mine формат MINE-XXXX)
    byedpi-args <port> [ttl]           Вывести флаги запуска ciadpi (ByeDPI SOCKS5)
    probe-socks5 <host> <port> [ms]    Проверить доступность SOCKS5 прокси (RFC 1928 handshake)
    validate-path <path>               Проверить путь импорта на безопасность (Path Traversal / symlink)
    sanitize-jar <name>                Проверить и нормализовать имя JAR файла
    aikar-flags <memory_mb> [--modern] Сгенерировать флаги JVM Aikar's Flags
    eula-check <dir>                   Проверить принятие EULA (true/false)
    eula-accept <dir>                  Автоматически принять EULA (eula=true)
    mod-inspect <jar_path>             Инспектировать JAR плагина или мода
    backup-create <src> <dst> [--type full|world_only|configs_only] [--include-backups] [--name <name>] [--exclude <pattern>]
                                       Создать резервную копию сервера/мира/конфигов
    perf <pid>                         Получить метрики процесса Minecraft (CPU%, RAM МБ)
    java-detect                        Обнаружить установленные Java/JDK среды (JSON)
    help, --help, -h                   Показать справку по командам

ПРИМЕЧАНИЕ:
    Команды bot-spawn / bot-list удалены из one-shot CLI (процесс сразу завершается);
    используйте постоянные N-API функции botSpawnNapi / botListNapi / botGetStateNapi в craft-sphere-rust.node.
"#
    );
}

fn parse_port(raw: &str) -> Result<u16, String> {
    let p = raw
        .parse::<u16>()
        .map_err(|_| format!("некорректный порт '{raw}'"))?;
    if p == 0 {
        return Err("порт должен быть в диапазоне 1..=65535".to_string());
    }
    Ok(p)
}

fn read_password_from_stdin() -> Result<String, String> {
    let mut buf = String::new();
    io::stdin()
        .take(4096)
        .read_to_string(&mut buf)
        .map_err(|e| format!("не удалось прочитать пароль из stdin: {e}"))?;
    let line = buf
        .lines()
        .next()
        .unwrap_or("")
        .trim_end_matches(['\r', '\n'])
        .to_string();
    Ok(line)
}

fn print_json_pretty<T: serde::Serialize>(val: &T) {
    match serde_json::to_string_pretty(val) {
        Ok(json) => println!("{}", json),
        Err(e) => {
            eprintln!("Ошибка сериализации JSON: {}", e);
            process::exit(1);
        }
    }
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
            match scanner::scan_directory(&args[2]) {
                Ok(info) => print_json_pretty(&info),
                Err(err) => {
                    eprintln!("Ошибка сканирования директории: {}", err);
                    process::exit(1);
                }
            }
        }

        "rcon" => {
            if args.len() < 5 {
                eprintln!("Ошибка: недостаточно аргументов для rcon.");
                eprintln!("Использование: craft-sphere-cli rcon <host> <port> --stdin-password <command>");
                eprintln!("   или задайте env CRAFTSPHERE_RCON_PASSWORD и вызовите: craft-sphere-cli rcon <host> <port> <command>");
                process::exit(1);
            }
            let host = &args[2];
            let port = match parse_port(&args[3]) {
                Ok(p) => p,
                Err(e) => {
                    eprintln!("Ошибка: {e}");
                    process::exit(1);
                }
            };

            let (pass, cmd_start) = if args[4] == "--stdin-password" {
                if args.len() < 6 {
                    eprintln!("Ошибка: укажите RCON команду после --stdin-password.");
                    process::exit(1);
                }
                match read_password_from_stdin() {
                    Ok(p) => (p, 5),
                    Err(e) => {
                        eprintln!("Ошибка: {e}");
                        process::exit(1);
                    }
                }
            } else if args[4] == "--env-password" {
                if args.len() < 6 {
                    eprintln!("Ошибка: укажите RCON команду после --env-password.");
                    process::exit(1);
                }
                match env::var("CRAFTSPHERE_RCON_PASSWORD") {
                    Ok(p) => (p, 5),
                    Err(_) => {
                        eprintln!("Ошибка: переменная окружения CRAFTSPHERE_RCON_PASSWORD не задана.");
                        process::exit(1);
                    }
                }
            } else {
                match env::var("CRAFTSPHERE_RCON_PASSWORD") {
                    Ok(p) => (p, 4),
                    Err(_) => {
                        eprintln!("Ошибка: передача пароля RCON в argv запрещена по соображениям безопасности.");
                        eprintln!("Используйте флаг --stdin-password или переменную окружения CRAFTSPHERE_RCON_PASSWORD.");
                        process::exit(1);
                    }
                }
            };

            let cmd = args[cmd_start..].join(" ");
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
            if args.iter().any(|a| a == "--mine") {
                println!("{}", tunnel::generate_room_code());
            } else {
                println!("{}", tunnel::generate_room_code_6());
            }
        }

        "byedpi-args" => {
            let port = if args.len() >= 3 {
                match parse_port(&args[2]) {
                    Ok(p) => p,
                    Err(e) => {
                        eprintln!("Ошибка: {e}");
                        process::exit(1);
                    }
                }
            } else {
                10808
            };
            let mut cfg = byedpi::ByeDpiConfig::default();
            cfg.port = port;
            if args.len() >= 4 {
                match args[3].parse::<u8>() {
                    Ok(ttl) => cfg = cfg.with_ttl(ttl),
                    Err(_) => {
                        eprintln!("Ошибка: некорректный ttl '{}'", args[3]);
                        process::exit(1);
                    }
                }
            }
            println!("{}", byedpi::build_cli_arguments(&cfg).join(" "));
        }

        "probe-socks5" => {
            let host = if args.len() >= 3 { &args[2] } else { "127.0.0.1" };
            let port = if args.len() >= 4 {
                match parse_port(&args[3]) {
                    Ok(p) => p,
                    Err(e) => {
                        eprintln!("Ошибка: {e}");
                        process::exit(1);
                    }
                }
            } else {
                10808
            };
            let timeout_ms = if args.len() >= 5 {
                match args[4].parse::<u64>() {
                    Ok(ms) if ms > 0 => ms,
                    _ => {
                        eprintln!("Ошибка: некорректный таймаут '{}'", args[4]);
                        process::exit(1);
                    }
                }
            } else {
                3000
            };
            match byedpi::probe_socks5_handshake(host, port, timeout_ms).await {
                Ok(true) => println!("true"),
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
            let mem = match args[2].parse::<u32>() {
                Ok(m) if m > 0 => m,
                _ => {
                    eprintln!("Ошибка: некорректный объем памяти '{}'", args[2]);
                    process::exit(1);
                }
            };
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
                Ok(info) => print_json_pretty(&info),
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
            let mut opts = backup::BackupOptions::default();

            let mut i = 4;
            while i < args.len() {
                match args[i].as_str() {
                    "--type" => {
                        i += 1;
                        let Some(val) = args.get(i) else {
                            eprintln!("Ошибка: отсутствует значение после --type.");
                            process::exit(1);
                        };
                        match backup::BackupType::from_str(val) {
                            Ok(bt) => opts.backup_type = bt,
                            Err(e) => {
                                eprintln!("Ошибка: {e}");
                                process::exit(1);
                            }
                        }
                    }
                    "--include-backups" => {
                        opts.exclude_backups_dir = false;
                    }
                    "--exclude-backups" => {
                        opts.exclude_backups_dir = true;
                    }
                    "--name" => {
                        i += 1;
                        let Some(val) = args.get(i) else {
                            eprintln!("Ошибка: отсутствует значение после --name.");
                            process::exit(1);
                        };
                        opts.custom_name = Some(val.clone());
                    }
                    "--exclude" => {
                        i += 1;
                        let Some(val) = args.get(i) else {
                            eprintln!("Ошибка: отсутствует значение после --exclude.");
                            process::exit(1);
                        };
                        opts.custom_exclusions.push(val.clone());
                    }
                    other => {
                        eprintln!("Ошибка: неизвестный флаг backup-create: '{other}'");
                        process::exit(1);
                    }
                }
                i += 1;
            }

            match backup::create_backup(src, dst, opts) {
                Ok(meta) => print_json_pretty(&meta),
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
                Ok(p) if p > 0 => p,
                _ => {
                    eprintln!("Ошибка: некорректный PID '{}'", args[2]);
                    process::exit(1);
                }
            };
            match perf_monitor::get_process_metrics(pid) {
                Ok(metrics) => print_json_pretty(&metrics),
                Err(err) => {
                    eprintln!("Ошибка получения метрик процесса: {}", err);
                    process::exit(1);
                }
            }
        }

        "java-detect" => {
            let envs = java_detector::JavaDetector::detect_all();
            print_json_pretty(&envs);
        }

        "bot-spawn" | "bot-list" => {
            eprintln!(
                "Ошибка: one-shot CLI команда '{}' недоступна, так как процесс CLI завершается и не может удерживать активную TCP-сессию бота.",
                command
            );
            eprintln!(
                "Используйте N-API функции botSpawnNapi / botListNapi / botGetStateNapi / botSendChatNapi / botMoveNapi / botTeleportNapi / botStopNapi из craft-sphere-rust.node."
            );
            process::exit(1);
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
