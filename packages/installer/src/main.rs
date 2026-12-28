#![windows_subsystem = "windows"]

mod tar_reader;
mod win32;

use base64::Engine;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::env;
use std::fs::{self, File};
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tao::window::WindowBuilder;
use wry::{WebContext, WebViewBuilder};

const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
const SFX_MAGIC: &[u8; 8] = b"CSFX1500";
const SFX_TRAILER_LEN: usize = 48; // [u64 payload_len][32B sha256][8B CSFX1500]
const ESTIMATED_UNPACKED_BYTES_FALLBACK: u64 = 320 * 1024 * 1024;
const REQUIRED_HEADROOM_BYTES: u64 = 128 * 1024 * 1024;
const RADMIN_DOWNLOAD_BYTES: u64 = 22 * 1024 * 1024;

const HTML_TEMPLATE: &str = include_str!("../ui/index.html");
const ICON_PNG: &[u8] = include_bytes!("../../../assets/icon.png");
const WEBVIEW2_BOOTSTRAPPER: &[u8] = include_bytes!("../assets/MicrosoftEdgeWebview2Setup.exe");
const WEBVIEW2_BOOTSTRAPPER_SIGNER: &str = "Microsoft Corporation";

#[derive(Debug, Clone)]
enum UserEvent {
    Wake,
    StartDrag,
    Minimize,
    Close,
    Progress {
        progress: f64,
        file: String,
        speed: String,
        stage: String,
    },
    Done {
        ok: bool,
        cancelled: bool,
        error: Option<String>,
        install_dir: String,
    },
    PathPicked(String),
    EnvInfo(EnvInfoPayload),
}

#[derive(Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
enum IpcMsg {
    Drag,
    Minimize,
    Close,
    CancelInstall,
    BrowseDir,
    QueryEnv {
        install_dir: String,
    },
    StartInstall {
        install_dir: String,
        desktop_shortcut: bool,
        start_menu: bool,
        install_radmin: bool,
    },
    LaunchApp {
        #[allow(dead_code)]
        install_dir: String,
    },
}

#[derive(Serialize)]
struct ProgressPayload {
    progress: f64,
    file: String,
    speed: String,
    stage: String,
}

#[derive(Debug, Clone, Serialize)]
struct EnvInfoPayload {
    app_version: String,
    default_dir: String,
    expanded_dir: String,
    free_bytes: Option<u64>,
    required_bytes: u64,
    writable: bool,
    is_signed: bool,
    radmin_download_mb: u32,
}

#[derive(Serialize)]
struct InitPayload {
    app_version: String,
    default_dir: String,
    logo_uri: String,
    is_signed: bool,
    required_bytes: u64,
    free_bytes: Option<u64>,
    writable: bool,
    radmin_download_mb: u32,
}

struct SfxBounds {
    start: u64,
    len: u64,
    sha256: [u8; 32],
}

fn find_sfx_payload_bounds(exe_path: &Path) -> Result<SfxBounds, String> {
    let mut f = File::open(exe_path).map_err(|e| format!("Не удалось открыть установщик: {e}"))?;
    let total_len = f.metadata().map_err(|e| e.to_string())?.len();
    if total_len < SFX_TRAILER_LEN as u64 {
        return Err("Файл установщика повреждён (слишком мал).".into());
    }
    f.seek(SeekFrom::End(-(SFX_TRAILER_LEN as i64)))
        .map_err(|e| e.to_string())?;
    let mut trailer = [0u8; SFX_TRAILER_LEN];
    f.read_exact(&mut trailer).map_err(|e| e.to_string())?;
    if &trailer[40..48] != SFX_MAGIC {
        return Err("В установщике отсутствует SFX-архив CSFX1500.".into());
    }
    let len = u64::from_le_bytes(trailer[0..8].try_into().unwrap());
    let mut sha256 = [0u8; 32];
    sha256.copy_from_slice(&trailer[8..40]);
    let start = total_len
        .checked_sub(SFX_TRAILER_LEN as u64 + len)
        .ok_or_else(|| "Некорректный размер SFX-архива.".to_string())?;
    Ok(SfxBounds { start, len, sha256 })
}

struct SeqSubReader {
    inner: BufReader<File>,
    remaining: u64,
}

impl SeqSubReader {
    fn new(mut file: File, start: u64, len: u64) -> std::io::Result<Self> {
        file.seek(SeekFrom::Start(start))?;
        Ok(Self {
            inner: BufReader::with_capacity(1024 * 1024, file),
            remaining: len,
        })
    }
}

impl Read for SeqSubReader {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if self.remaining == 0 {
            return Ok(0);
        }
        let max_read = (self.remaining).min(buf.len() as u64) as usize;
        let n = self.inner.read(&mut buf[..max_read])?;
        self.remaining -= n as u64;
        Ok(n)
    }
}

fn verify_sfx_sha256(
    exe_path: &Path,
    bounds: &SfxBounds,
    cancel: &AtomicBool,
) -> Result<(), String> {
    let file = File::open(exe_path).map_err(|e| format!("Не удалось открыть установщик: {e}"))?;
    let mut reader = SeqSubReader::new(file, bounds.start, bounds.len)
        .map_err(|e| format!("Ошибка позиционирования в архиве: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 512 * 1024];
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err("CANCELLED".into());
        }
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("Ошибка чтения SFX-архива: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let actual = hasher.finalize();
    if actual.as_slice() != bounds.sha256.as_slice() {
        return Err("Целостность архива установщика нарушена (SHA-256 не совпал).".into());
    }
    Ok(())
}

fn rollback_created(created_files: &[PathBuf], created_dirs: &[PathBuf]) {
    for f in created_files.iter().rev() {
        let _ = fs::remove_file(f);
    }
    for d in created_dirs.iter().rev() {
        let _ = fs::remove_dir(d);
    }
}

fn dir_size_bytes(path: &Path) -> u64 {
    let mut total = 0u64;
    let Ok(rd) = fs::read_dir(path) else {
        return 0;
    };
    for e in rd.flatten() {
        let p = e.path();
        if let Ok(m) = e.metadata() {
            if m.is_file() {
                total = total.saturating_add(m.len());
            } else if m.is_dir() {
                total = total.saturating_add(dir_size_bytes(&p));
            }
        }
    }
    total
}

fn estimate_required_bytes(exe_path: &Path, install_radmin: bool) -> u64 {
    let base = find_sfx_payload_bounds(exe_path)
        .map(|b| (b.len.saturating_mul(3)).max(ESTIMATED_UNPACKED_BYTES_FALLBACK))
        .unwrap_or(ESTIMATED_UNPACKED_BYTES_FALLBACK);
    if install_radmin {
        base.saturating_add(RADMIN_DOWNLOAD_BYTES)
    } else {
        base
    }
}

fn build_env_info(raw_dir: &str, install_radmin: bool) -> EnvInfoPayload {
    let default_dir = win32::expand_env_path(r"%LOCALAPPDATA%\CraftSphere")
        .display()
        .to_string();
    let expanded = if raw_dir.trim().is_empty() {
        PathBuf::from(&default_dir)
    } else {
        win32::expand_env_path(raw_dir)
    };
    let exe_path = env::current_exe().unwrap_or_default();
    let is_signed = win32::verify_authenticode(&exe_path, None).is_ok();
    let free_bytes = win32::get_disk_free_bytes(&expanded);
    let required_bytes = estimate_required_bytes(&exe_path, install_radmin);
    let writable = win32::check_dir_writable(&expanded);
    EnvInfoPayload {
        app_version: APP_VERSION.to_string(),
        default_dir,
        expanded_dir: expanded.display().to_string(),
        free_bytes,
        required_bytes,
        writable,
        is_signed,
        radmin_download_mb: (RADMIN_DOWNLOAD_BYTES / (1024 * 1024)) as u32,
    }
}

fn perform_install(
    install_dir: &Path,
    desktop_shortcut: bool,
    start_menu: bool,
    install_radmin: bool,
    cancel: &AtomicBool,
    mut on_progress: impl FnMut(f64, &str, &str, &str),
) -> Result<(), String> {
    if install_dir.as_os_str().is_empty() || !install_dir.is_absolute() {
        return Err("Укажите корректный абсолютный путь установки.".into());
    }
    if win32::is_path_dangerous(install_dir) {
        return Err(format!(
            "Нельзя устанавливать напрямую в системный каталог: {}",
            install_dir.display()
        ));
    }

    let exe_path = env::current_exe().map_err(|e| e.to_string())?;
    let required_bytes = estimate_required_bytes(&exe_path, install_radmin);

    on_progress(0.02, "Проверка свободного места и прав записи...", "—", "preflight");
    if let Some(free) = win32::get_disk_free_bytes(install_dir) {
        let needed = required_bytes.saturating_add(REQUIRED_HEADROOM_BYTES);
        if free < needed {
            let free_mb = free / (1024 * 1024);
            let need_mb = needed / (1024 * 1024);
            return Err(format!(
                "Недостаточно свободного места на диске: доступно {free_mb} МиБ, требуется минимум {need_mb} МиБ."
            ));
        }
    }
    if !win32::check_dir_writable(install_dir) {
        return Err(format!(
            "Нет прав на запись в каталог '{}'. Выберите папку пользователя или запустите от имени администратора.",
            install_dir.display()
        ));
    }

    let existed_before = install_dir.exists();
    fs::create_dir_all(install_dir)
        .map_err(|e| format!("Не удалось создать папку {}: {e}", install_dir.display()))?;

    on_progress(0.05, "Остановка активных процессов CraftSphere...", "—", "stop_procs");
    let stopped = win32::stop_app_processes_in_dir(install_dir);
    if stopped > 0 {
        thread::sleep(std::time::Duration::from_millis(300));
    }

    if cancel.load(Ordering::Relaxed) {
        if !existed_before {
            let _ = fs::remove_dir(install_dir);
        }
        return Err("CANCELLED".into());
    }

    on_progress(0.07, "Проверка целостности архива (SHA-256)...", "—", "verify");
    let bounds = find_sfx_payload_bounds(&exe_path)?;
    verify_sfx_sha256(&exe_path, &bounds, cancel)?;

    on_progress(0.14, "Распаковка модулей (tar + zstd)...", "—", "extract");
    let file = File::open(&exe_path).map_err(|e| e.to_string())?;
    let sub = SeqSubReader::new(file, bounds.start, bounds.len).map_err(|e| e.to_string())?;
    let decoder = zstd::stream::read::Decoder::new(sub)
        .map_err(|e| format!("Ошибка инициализации zstd: {e}"))?;

    let started = Instant::now();
    let mut last_emit = Instant::now();
    let est_unpacked = required_bytes.saturating_sub(if install_radmin { RADMIN_DOWNLOAD_BYTES } else { 0 });

    let mut stats = tar_reader::TarStats {
        files: 0,
        dirs: 0,
        bytes: 0,
        created_files: Vec::new(),
        created_dirs: Vec::new(),
    };
    let extract_res = tar_reader::extract_tar_stream(
        decoder,
        install_dir,
        est_unpacked,
        cancel,
        &mut stats,
        |ratio, done_bytes, rel_file| {
            if last_emit.elapsed().as_millis() >= 60 {
                last_emit = Instant::now();
                let secs = started.elapsed().as_secs_f64().max(0.05);
                let mb_s = (done_bytes as f64 / (1024.0 * 1024.0)) / secs;
                let pct = 0.14 + ratio * 0.72;
                on_progress(pct, rel_file, &format!("{mb_s:.1} МБ/с"), "extract");
            }
        },
    );

    if let Err(err) = extract_res {
        win32::log_line(&format!("Extract aborted ({err}), rolling back created files..."));
        rollback_created(&stats.created_files, &stats.created_dirs);
        if !existed_before {
            let _ = fs::remove_dir_all(install_dir);
        }
        return Err(err);
    }

    if cancel.load(Ordering::Relaxed) {
        rollback_created(&stats.created_files, &stats.created_dirs);
        if !existed_before {
            let _ = fs::remove_dir(install_dir);
        }
        return Err("CANCELLED".into());
    }

    if install_radmin {
        on_progress(0.87, "Загрузка официального Radmin VPN...", "—", "radmin");
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let radmin_tmp = env::temp_dir().join(format!("CS_RadminVPN_{}_{}.exe", std::process::id(), nonce));
        let dl_res = win32::download_radmin_vpn(&radmin_tmp, cancel, |frac, recv, total| {
            let pct = 0.87 + frac * 0.05;
            let info = if total > 0 {
                format!(
                    "Загрузка Radmin VPN: {:.1} / {:.1} МиБ",
                    recv as f64 / 1_048_576.0,
                    total as f64 / 1_048_576.0
                )
            } else {
                format!("Загрузка Radmin VPN: {:.1} МиБ", recv as f64 / 1_048_576.0)
            };
            on_progress(pct, &info, "HTTPS", "radmin");
        });
        if let Err(e) = dl_res {
            let _ = fs::remove_file(&radmin_tmp);
            if e == "CANCELLED" {
                rollback_created(&stats.created_files, &stats.created_dirs);
                if !existed_before {
                    let _ = fs::remove_dir(install_dir);
                }
                return Err(e);
            }
            return Err(format!("Не удалось загрузить Radmin VPN: {e}"));
        }
        on_progress(0.925, "Установка Radmin VPN (проверка подписи пройдена)...", "—", "radmin");
        let status = Command::new(&radmin_tmp)
            .args(["/VERYSILENT", "/NORESTART"])
            .status();
        let _ = fs::remove_file(&radmin_tmp);
        match status {
            Ok(st) if st.success() => {
                // Remove extra Radmin VPN desktop shortcut if created
                for dir in win32::get_desktop_dirs() {
                    let _ = fs::remove_file(dir.join("Radmin VPN.lnk"));
                }
            }
            Ok(st) => {
                return Err(format!(
                    "Установщик Radmin VPN завершился с кодом {}. Возможно, требуются права администратора.",
                    st.code().unwrap_or(-1)
                ));
            }
            Err(e) => {
                return Err(format!("Не удалось запустить установщик Radmin VPN: {e}"));
            }
        }
    }

    let app_exe = install_dir.join("CraftSphere.exe");
    if desktop_shortcut {
        on_progress(0.95, "Desktop\\CraftSphere.lnk", "—", "shortcuts");
        for dir in win32::get_desktop_dirs() {
            let lnk = dir.join("CraftSphere.lnk");
            if let Err(e) = win32::create_shortcut(&app_exe, &lnk, &format!("CraftSphere {APP_VERSION}")) {
                win32::log_line(&format!("Desktop shortcut warning: {e}"));
            }
        }
    }

    if start_menu {
        on_progress(0.97, "StartMenu\\CraftSphere\\CraftSphere.lnk", "—", "shortcuts");
        if let Some(programs) = win32::get_start_menu_dir() {
            let lnk = programs.join("CraftSphere").join("CraftSphere.lnk");
            if let Err(e) = win32::create_shortcut(&app_exe, &lnk, &format!("CraftSphere {APP_VERSION}")) {
                win32::log_line(&format!("Start menu shortcut warning: {e}"));
            }
        }
    }

    on_progress(0.99, "Регистрация в HKCU и деинсталлятор...", "—", "register");
    let installed_kb = (dir_size_bytes(install_dir) / 1024).min(u32::MAX as u64) as u32;
    if let Err(e) = win32::register_uninstall_hkcu(install_dir, APP_VERSION, installed_kb) {
        win32::log_line(&format!("HKCU uninstall registration warning: {e}"));
    }

    win32::log_line(&format!(
        "Install completed: dir='{}', files={}, dirs={}, bytes={}",
        install_dir.display(),
        stats.files,
        stats.dirs,
        stats.bytes
    ));
    on_progress(1.0, "Все модули успешно развёрнуты", "Готово", "done");
    Ok(())
}

fn run_silent(args: &[String]) -> i32 {
    if args.iter().any(|a| a == "--help" || a == "-h" || a == "/?") {
        win32::log_line("Help requested via CLI");
        return 0;
    }

    let mut dir = win32::expand_env_path(r"%LOCALAPPDATA%\CraftSphere");
    let mut desktop_shortcut = true;
    let mut start_menu = true;
    let mut radmin = false;

    let mut i = 0;
    while i < args.len() {
        let a = &args[i];
        if let Some(v) = a.strip_prefix("--dir=") {
            dir = win32::expand_env_path(v);
        } else if a == "--dir" && i + 1 < args.len() {
            dir = win32::expand_env_path(&args[i + 1]);
            i += 1;
        } else if a == "--no-shortcuts" {
            desktop_shortcut = false;
            start_menu = false;
        } else if a == "--no-desktop-shortcut" {
            desktop_shortcut = false;
        } else if a == "--no-start-menu" {
            start_menu = false;
        } else if a == "--no-radmin" {
            radmin = false;
        } else if a == "--radmin" {
            radmin = true;
        }
        i += 1;
    }

    let cancel = AtomicBool::new(false);
    win32::log_line(&format!(
        "Starting silent install v{APP_VERSION} to '{}' (desktop={desktop_shortcut}, start_menu={start_menu}, radmin={radmin})",
        dir.display()
    ));
    match perform_install(&dir, desktop_shortcut, start_menu, radmin, &cancel, |_, _, _, _| {}) {
        Ok(()) => 0,
        Err(e) => {
            win32::log_line(&format!("Silent install FAILED: {e}"));
            1
        }
    }
}

fn install_webview2_bootstrapper() -> Result<(), String> {
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let setup_path = env::temp_dir().join(format!(
        "CS_MicrosoftEdgeWebview2Setup_{}_{}.exe",
        std::process::id(),
        nonce
    ));
    fs::write(&setup_path, WEBVIEW2_BOOTSTRAPPER)
        .map_err(|e| format!("Не удалось распаковать WebView2: {e}"))?;

    struct Cleanup(PathBuf);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.0);
        }
    }
    let _cleanup = Cleanup(setup_path.clone());

    win32::verify_authenticode(&setup_path, Some(WEBVIEW2_BOOTSTRAPPER_SIGNER))
        .map_err(|e| format!("Ошибка проверки подписи WebView2 bootstrapper: {e}"))?;

    let status = Command::new(&setup_path)
        .args(["/silent", "/install"])
        .status()
        .map_err(|e| format!("Не удалось запустить установщик WebView2: {e}"))?;
    if !status.success() {
        return Err(format!(
            "Установщик WebView2 завершился с кодом {}",
            status.code().unwrap_or(-1)
        ));
    }
    Ok(())
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args
        .iter()
        .any(|a| a == "--silent" || a == "/S" || a == "/VERYSILENT" || a == "--help")
    {
        let code = run_silent(&args[1..]);
        std::process::exit(code);
    }

    let logo_b64 = base64::engine::general_purpose::STANDARD.encode(ICON_PNG);
    let logo_uri = format!("data:image/png;base64,{logo_b64}");
    let env_init = build_env_info("", false);

    let init_json = serde_json::to_string(&InitPayload {
        app_version: env_init.app_version,
        default_dir: env_init.default_dir,
        logo_uri,
        is_signed: env_init.is_signed,
        required_bytes: env_init.required_bytes,
        free_bytes: env_init.free_bytes,
        writable: env_init.writable,
        radmin_download_mb: env_init.radmin_download_mb,
    })
    .unwrap_or_else(|_| "{}".into());

    // Single-pass safe JSON injection (prevents XSS / broken HTML attributes from special chars in path).
    let html = HTML_TEMPLATE.replace("/*__INSTALLER_INIT_JSON__*/null", &init_json);

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let window_icon = image::load_from_memory(ICON_PNG).ok().and_then(|img| {
        let rgba = img.into_rgba8();
        let (w, h) = rgba.dimensions();
        tao::window::Icon::from_rgba(rgba.into_raw(), w, h).ok()
    });

    let window = WindowBuilder::new()
        .with_title(format!("CraftSphere {APP_VERSION} — Установщик"))
        .with_inner_size(LogicalSize::new(860.0, 578.0))
        .with_resizable(false)
        .with_decorations(false)
        .with_window_icon(window_icon)
        .build(&event_loop)
        .expect("Не удалось создать окно установщика");

    if let Some(monitor) = window.current_monitor() {
        let msize = monitor.size();
        let wsize = window.outer_size();
        let x = ((msize.width as i32) - (wsize.width as i32)) / 2;
        let y = ((msize.height as i32) - (wsize.height as i32)) / 2;
        window.set_outer_position(tao::dpi::PhysicalPosition::new(x.max(0), y.max(0)));
    }

    let (ipc_tx, ipc_rx) = mpsc::channel::<IpcMsg>();
    let webview_data_dir = env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(env::temp_dir)
        .join("CraftSphere")
        .join("installer-webview2");
    let _ = fs::create_dir_all(&webview_data_dir);
    let mut web_context = WebContext::new(Some(webview_data_dir));

    let build_webview = |ctx: &mut WebContext| {
        let ipc_proxy = proxy.clone();
        let ipc_tx = ipc_tx.clone();
        WebViewBuilder::with_web_context(ctx)
            .with_html(html.clone())
            .with_ipc_handler(move |req| {
                if let Ok(msg) = serde_json::from_str::<IpcMsg>(req.body()) {
                    match msg {
                        IpcMsg::Drag => {
                            let _ = ipc_proxy.send_event(UserEvent::StartDrag);
                        }
                        IpcMsg::Minimize => {
                            let _ = ipc_proxy.send_event(UserEvent::Minimize);
                        }
                        IpcMsg::Close => {
                            let _ = ipc_proxy.send_event(UserEvent::Close);
                        }
                        other => {
                            let _ = ipc_tx.send(other);
                            let _ = ipc_proxy.send_event(UserEvent::Wake);
                        }
                    }
                }
            })
            .build(&window)
    };

    let webview = match build_webview(&mut web_context) {
        Ok(wv) => wv,
        Err(first_err) => match install_webview2_bootstrapper() {
            Ok(()) => match build_webview(&mut web_context) {
                Ok(wv) => wv,
                Err(second_err) => {
                    let _ = rfd::MessageDialog::new()
                        .set_level(rfd::MessageLevel::Error)
                        .set_title("CraftSphere — Ошибка WebView2")
                        .set_description(format!(
                            "Не удалось инициализировать Microsoft Edge WebView2.\n\nПервичная ошибка: {first_err}\nПосле автоустановки: {second_err}"
                        ))
                        .set_buttons(rfd::MessageButtons::Ok)
                        .show();
                    std::process::exit(1);
                }
            },
            Err(install_err) => {
                let _ = rfd::MessageDialog::new()
                    .set_level(rfd::MessageLevel::Error)
                    .set_title("CraftSphere — Ошибка WebView2")
                    .set_description(format!(
                        "Не удалось инициализировать Microsoft Edge WebView2.\n\nОшибка: {first_err}\nАвтоустановка: {install_err}"
                    ))
                    .set_buttons(rfd::MessageButtons::Ok)
                    .show();
                std::process::exit(1);
            }
        },
    };

    let is_installing = Arc::new(AtomicBool::new(false));
    let cancel_flag = Arc::new(AtomicBool::new(false));
    let browse_open = Arc::new(AtomicBool::new(false));
    let last_installed_dir: Arc<Mutex<Option<PathBuf>>> = Arc::new(Mutex::new(None));

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;

        while let Ok(msg) = ipc_rx.try_recv() {
            match msg {
                IpcMsg::Drag | IpcMsg::Minimize | IpcMsg::Close => {}
                IpcMsg::CancelInstall => {
                    if is_installing.load(Ordering::Relaxed) {
                        cancel_flag.store(true, Ordering::Relaxed);
                    }
                }
                IpcMsg::BrowseDir => {
                    if browse_open
                        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                        .is_ok()
                    {
                        if let Some(folder) = rfd::FileDialog::new().set_parent(&window).pick_folder()
                        {
                            let target = folder.join("CraftSphere");
                            let _ = proxy.send_event(UserEvent::PathPicked(
                                target.display().to_string(),
                            ));
                        }
                        browse_open.store(false, Ordering::SeqCst);
                    }
                }
                IpcMsg::QueryEnv { install_dir } => {
                    let p = proxy.clone();
                    thread::spawn(move || {
                        let info = build_env_info(&install_dir, false);
                        let _ = p.send_event(UserEvent::EnvInfo(info));
                    });
                }
                IpcMsg::StartInstall {
                    install_dir,
                    desktop_shortcut,
                    start_menu,
                    install_radmin,
                } => {
                    if is_installing
                        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                        .is_err()
                    {
                        continue;
                    }
                    cancel_flag.store(false, Ordering::SeqCst);
                    let p = proxy.clone();
                    let dir = win32::expand_env_path(&install_dir);
                    let installing_ref = Arc::clone(&is_installing);
                    let cancel_ref = Arc::clone(&cancel_flag);
                    let installed_ref = Arc::clone(&last_installed_dir);

                    thread::spawn(move || {
                        let res = perform_install(
                            &dir,
                            desktop_shortcut,
                            start_menu,
                            install_radmin,
                            &cancel_ref,
                            |progress, file, speed, stage| {
                                let _ = p.send_event(UserEvent::Progress {
                                    progress,
                                    file: file.to_string(),
                                    speed: speed.to_string(),
                                    stage: stage.to_string(),
                                });
                            },
                        );
                        installing_ref.store(false, Ordering::SeqCst);
                        match res {
                            Ok(()) => {
                                if let Ok(mut guard) = installed_ref.lock() {
                                    *guard = Some(dir.clone());
                                }
                                let _ = p.send_event(UserEvent::Done {
                                    ok: true,
                                    cancelled: false,
                                    error: None,
                                    install_dir: dir.display().to_string(),
                                });
                            }
                            Err(err) if err == "CANCELLED" => {
                                let _ = p.send_event(UserEvent::Done {
                                    ok: false,
                                    cancelled: true,
                                    error: Some("Установка отменена пользователем. Созданные файлы удалены.".into()),
                                    install_dir: dir.display().to_string(),
                                });
                            }
                            Err(err) => {
                                let _ = p.send_event(UserEvent::Done {
                                    ok: false,
                                    cancelled: false,
                                    error: Some(err),
                                    install_dir: dir.display().to_string(),
                                });
                            }
                        }
                    });
                }
                IpcMsg::LaunchApp { install_dir: _ } => {
                    // Only launch from the directory actually verified and installed by Rust.
                    let target_dir = last_installed_dir.lock().ok().and_then(|g| g.clone());
                    if let Some(dir) = target_dir {
                        let exe = dir.join("CraftSphere.exe");
                        if exe.exists() {
                            let _ = Command::new(exe).current_dir(&dir).spawn();
                        }
                    }
                    *control_flow = ControlFlow::Exit;
                }
            }
        }

        match event {
            Event::UserEvent(UserEvent::Wake) => {}
            Event::UserEvent(UserEvent::StartDrag) => {
                let _ = window.drag_window();
            }
            Event::UserEvent(UserEvent::Minimize) => {
                window.set_minimized(true);
            }
            Event::UserEvent(UserEvent::Close) => {
                if is_installing.load(Ordering::Relaxed) {
                    cancel_flag.store(true, Ordering::Relaxed);
                } else {
                    *control_flow = ControlFlow::Exit;
                }
            }
            Event::UserEvent(UserEvent::Progress {
                progress,
                file,
                speed,
                stage,
            }) => {
                if let Ok(json) = serde_json::to_string(&ProgressPayload {
                    progress,
                    file,
                    speed,
                    stage,
                }) {
                    let _ = webview.evaluate_script(&format!(
                        "window.__onInstallerProgress && window.__onInstallerProgress({json});"
                    ));
                }
            }
            Event::UserEvent(UserEvent::Done {
                ok,
                cancelled,
                error,
                install_dir,
            }) => {
                let err_json = serde_json::to_string(&error).unwrap_or_else(|_| "null".into());
                let dir_json = serde_json::to_string(&install_dir).unwrap_or_else(|_| "\"\"".into());
                let _ = webview.evaluate_script(&format!(
                    "window.__onInstallerDone && window.__onInstallerDone({ok}, {err_json}, {cancelled}, {dir_json});"
                ));
            }
            Event::UserEvent(UserEvent::PathPicked(path)) => {
                if let Ok(json) = serde_json::to_string(&path) {
                    let _ = webview.evaluate_script(&format!(
                        "window.__onInstallerPathPicked && window.__onInstallerPathPicked({json});"
                    ));
                }
            }
            Event::UserEvent(UserEvent::EnvInfo(info)) => {
                if let Ok(json) = serde_json::to_string(&info) {
                    let _ = webview.evaluate_script(&format!(
                        "window.__onInstallerEnvInfo && window.__onInstallerEnvInfo({json});"
                    ));
                }
            }
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                if is_installing.load(Ordering::Relaxed) {
                    cancel_flag.store(true, Ordering::Relaxed);
                } else {
                    *control_flow = ControlFlow::Exit;
                }
            }
            _ => {}
        }
    });
}
