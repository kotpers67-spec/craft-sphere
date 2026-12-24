#![windows_subsystem = "windows"]

use base64::Engine;
use serde::{Deserialize, Serialize};
use std::env;
use std::fs::{self, File};
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::mpsc;
use std::thread;
use std::time::Instant;
use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tao::window::WindowBuilder;
use wry::{WebContext, WebViewBuilder};

const SFX_MAGIC: &[u8; 8] = b"CSFX1400";
const HTML_TEMPLATE: &str = include_str!("../ui/index.html");
const ICON_PNG: &[u8] = include_bytes!("../../../assets/icon.png");
const WEBVIEW2_BOOTSTRAPPER: &[u8] = include_bytes!("../assets/MicrosoftEdgeWebview2Setup.exe");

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
    },
    Done {
        ok: bool,
        error: Option<String>,
    },
    PathPicked(String),
}

#[derive(Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
enum IpcMsg {
    Drag,
    Minimize,
    Close,
    BrowseDir,
    StartInstall {
        install_dir: String,
        desktop_shortcut: bool,
        start_menu: bool,
        install_radmin: bool,
    },
    LaunchApp {
        install_dir: String,
    },
}

#[derive(Serialize)]
struct ProgressPayload {
    progress: f64,
    file: String,
    speed: String,
}

fn expand_env_path(raw: &str) -> PathBuf {
    let mut s = raw.trim().to_string();
    if s.contains("%LOCALAPPDATA%") {
        if let Ok(val) = env::var("LOCALAPPDATA") {
            s = s.replace("%LOCALAPPDATA%", &val);
        }
    }
    if s.contains("%PROGRAMFILES%") {
        if let Ok(val) = env::var("PROGRAMFILES") {
            s = s.replace("%PROGRAMFILES%", &val);
        }
    }
    PathBuf::from(s)
}

fn find_sfx_payload_bounds(exe_path: &Path) -> Result<(u64, u64), String> {
    let mut f = File::open(exe_path).map_err(|e| format!("Не удалось открыть установщик: {e}"))?;
    let total_len = f.metadata().map_err(|e| e.to_string())?.len();
    if total_len < 16 {
        return Err("Файл установщика повреждён (слишком мал).".into());
    }
    f.seek(SeekFrom::End(-16)).map_err(|e| e.to_string())?;
    let mut trailer = [0u8; 16];
    f.read_exact(&mut trailer).map_err(|e| e.to_string())?;
    if &trailer[8..16] != SFX_MAGIC {
        return Err("В установщике отсутствует SFX-архив.".into());
    }
    let zip_len = u64::from_le_bytes(trailer[0..8].try_into().unwrap());
    let zip_start = total_len
        .checked_sub(16 + zip_len)
        .ok_or_else(|| "Некорректный размер SFX-архива.".to_string())?;
    Ok((zip_start, zip_len))
}

struct SubReader {
    file: File,
    start: u64,
    len: u64,
    pos: u64,
}

impl Read for SubReader {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if self.pos >= self.len {
            return Ok(0);
        }
        let max_read = (self.len - self.pos).min(buf.len() as u64) as usize;
        self.file.seek(SeekFrom::Start(self.start + self.pos))?;
        let n = self.file.read(&mut buf[..max_read])?;
        self.pos += n as u64;
        Ok(n)
    }
}

impl Seek for SubReader {
    fn seek(&mut self, pos: SeekFrom) -> std::io::Result<u64> {
        let next: i64 = match pos {
            SeekFrom::Start(v) => v as i64,
            SeekFrom::End(v) => self.len as i64 + v,
            SeekFrom::Current(v) => self.pos as i64 + v,
        };
        if next < 0 {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "negative seek"));
        }
        self.pos = (next as u64).min(self.len);
        Ok(self.pos)
    }
}

fn create_shortcut(target: &Path, lnk_path: &Path) {
    if let Some(parent) = lnk_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let ps = format!(
        "$s=(New-Object -COM WScript.Shell).CreateShortcut('{}');$s.TargetPath='{}';$s.WorkingDirectory='{}';$s.IconLocation='{},0';$s.Save()",
        lnk_path.display().to_string().replace('\'', "''"),
        target.display().to_string().replace('\'', "''"),
        target.parent().unwrap_or(target).display().to_string().replace('\'', "''"),
        target.display().to_string().replace('\'', "''")
    );
    let _ = Command::new("powershell")
        .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &ps])
        .output();
}

fn register_uninstall(install_dir: &Path) {
    let exe = install_dir.join("CraftSphere.exe");
    let key = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\CraftSphere";
    let _ = Command::new("reg")
        .args(["add", key, "/v", "DisplayName", "/t", "REG_SZ", "/d", "CraftSphere 1.4.1", "/f"])
        .output();
    let _ = Command::new("reg")
        .args(["add", key, "/v", "DisplayVersion", "/t", "REG_SZ", "/d", "1.4.1", "/f"])
        .output();
    let _ = Command::new("reg")
        .args(["add", key, "/v", "Publisher", "/t", "REG_SZ", "/d", "CraftSphere Team", "/f"])
        .output();
    let _ = Command::new("reg")
        .args([
            "add",
            key,
            "/v",
            "InstallLocation",
            "/t",
            "REG_SZ",
            "/d",
            &install_dir.display().to_string(),
            "/f",
        ])
        .output();
    let _ = Command::new("reg")
        .args([
            "add",
            key,
            "/v",
            "DisplayIcon",
            "/t",
            "REG_SZ",
            "/d",
            &exe.display().to_string(),
            "/f",
        ])
        .output();
}

fn perform_install(
    install_dir: &Path,
    desktop_shortcut: bool,
    start_menu: bool,
    install_radmin: bool,
    mut on_progress: impl FnMut(f64, &str, &str),
) -> Result<(), String> {
    on_progress(0.02, "Подготовка каталога установки...", "—");
    fs::create_dir_all(install_dir)
        .map_err(|e| format!("Не удалось создать папку {}: {e}", install_dir.display()))?;

    let _ = Command::new("taskkill")
        .args(["/F", "/IM", "CraftSphere.exe"])
        .output();

    on_progress(0.04, "Чтение архива модулей...", "—");
    let exe_path = env::current_exe().map_err(|e| e.to_string())?;
    let (zip_start, zip_len) = find_sfx_payload_bounds(&exe_path)?;
    let file = File::open(&exe_path).map_err(|e| e.to_string())?;
    let reader = BufReader::with_capacity(
        512 * 1024,
        SubReader {
            file,
            start: zip_start,
            len: zip_len,
            pos: 0,
        },
    );

    let mut archive = zip::ZipArchive::new(reader).map_err(|e| format!("Ошибка чтения архива: {e}"))?;
    let total_files = archive.len().max(1);
    let started = Instant::now();
    let mut last_emit = Instant::now();
    let mut total_bytes: u64 = 0;

    on_progress(0.05, "Распаковка файлов приложения...", "—");

    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let rel_path = match entry.enclosed_name() {
            Some(p) => p.to_path_buf(),
            None => continue,
        };
        let out_path = install_dir.join(&rel_path);

        if entry.is_dir() {
            fs::create_dir_all(&out_path).map_err(|e| e.to_string())?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let mut out_file = File::create(&out_path).map_err(|e| e.to_string())?;
            let n = std::io::copy(&mut entry, &mut out_file).map_err(|e| e.to_string())?;
            total_bytes += n;
        }

        if last_emit.elapsed().as_millis() >= 60 || i + 1 == total_files {
            last_emit = Instant::now();
            let secs = started.elapsed().as_secs_f64().max(0.05);
            let mb_s = (total_bytes as f64 / (1024.0 * 1024.0)) / secs;
            let pct = 0.05 + ((i + 1) as f64 / total_files as f64) * 0.85;
            on_progress(
                pct,
                &rel_path.display().to_string(),
                &format!("{mb_s:.1} МБ/с"),
            );
        }
    }

    if install_radmin {
        let radmin_exe = install_dir.join("installers").join("RadminVPN.exe");
        if radmin_exe.exists() {
            on_progress(0.92, "Установка базового Radmin VPN...", "—");
            let _ = Command::new(&radmin_exe)
                .args(["/VERYSILENT", "/NORESTART"])
                .output();
        }
    }

    let app_exe = install_dir.join("CraftSphere.exe");
    if desktop_shortcut {
        on_progress(0.95, "Desktop\\CraftSphere 1.4.1.lnk", "—");
        let mut desktop_dirs: Vec<PathBuf> = Vec::new();
        if let Ok(out) = Command::new("powershell")
            .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", "[Environment]::GetFolderPath('Desktop')"])
            .output()
        {
            let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if !p.is_empty() {
                desktop_dirs.push(PathBuf::from(p));
            }
        }
        if let Ok(profile) = env::var("USERPROFILE") {
            let p = PathBuf::from(&profile).join("Desktop");
            if !desktop_dirs.contains(&p) {
                desktop_dirs.push(p);
            }
            let od = PathBuf::from(&profile).join("OneDrive").join("Desktop");
            if od.exists() && !desktop_dirs.contains(&od) {
                desktop_dirs.push(od);
            }
        }
        for var in ["OneDrive", "OneDriveConsumer"] {
            if let Ok(od_root) = env::var(var) {
                let od = PathBuf::from(od_root).join("Desktop");
                if od.exists() && !desktop_dirs.contains(&od) {
                    desktop_dirs.push(od);
                }
            }
        }
        for dir in desktop_dirs {
            if dir.exists() {
                let lnk = dir.join("CraftSphere.lnk");
                create_shortcut(&app_exe, &lnk);
            }
        }
    }

    if start_menu {
        on_progress(0.97, "StartMenu\\CraftSphere\\CraftSphere.lnk", "—");
        if let Ok(appdata) = env::var("APPDATA") {
            let lnk = PathBuf::from(appdata)
                .join("Microsoft\\Windows\\Start Menu\\Programs\\CraftSphere\\CraftSphere.lnk");
            create_shortcut(&app_exe, &lnk);
        }
    }

    on_progress(0.99, "Регистрация приложения в Windows...", "—");
    register_uninstall(install_dir);
    on_progress(1.0, "Все модули успешно развёрнуты", "Готово");
    Ok(())
}

fn run_silent(args: &[String]) -> i32 {
    let mut dir = expand_env_path(r"%LOCALAPPDATA%\CraftSphere");
    let mut shortcuts = true;
    let mut radmin = false;

    let mut i = 0;
    while i < args.len() {
        let a = &args[i];
        if let Some(v) = a.strip_prefix("--dir=") {
            dir = expand_env_path(v.trim_matches('"'));
        } else if a == "--dir" && i + 1 < args.len() {
            dir = expand_env_path(args[i + 1].trim_matches('"'));
            i += 1;
        } else if a == "--no-shortcuts" {
            shortcuts = false;
        } else if a == "--no-radmin" {
            radmin = false;
        } else if a == "--radmin" {
            radmin = true;
        }
        i += 1;
    }

    match perform_install(&dir, shortcuts, shortcuts, radmin, |_, _, _| {}) {
        Ok(()) => 0,
        Err(e) => {
            eprintln!("Ошибка установки: {e}");
            1
        }
    }
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.iter().any(|a| a == "--silent" || a == "/S" || a == "/VERYSILENT") {
        let code = run_silent(&args[1..]);
        std::process::exit(code);
    }

    let logo_b64 = base64::engine::general_purpose::STANDARD.encode(ICON_PNG);
    let logo_uri = format!("data:image/png;base64,{logo_b64}");
    let default_dir_raw = expand_env_path(r"%LOCALAPPDATA%\CraftSphere")
        .display()
        .to_string();
    let default_dir_js = default_dir_raw.replace('\\', "\\\\");
    let html = HTML_TEMPLATE
        .replace("__CRAFTSPHERE_LOGO_URI__", &logo_uri)
        .replace("value=\"__DEFAULT_INSTALL_DIR__\"", &format!("value=\"{default_dir_raw}\""))
        .replace("__DEFAULT_INSTALL_DIR__", &default_dir_js);

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let window_icon = image::load_from_memory(ICON_PNG).ok().map(|img| {
        let rgba = img.into_rgba8();
        let (w, h) = rgba.dimensions();
        tao::window::Icon::from_rgba(rgba.into_raw(), w, h).ok()
    }).flatten();

    let window = WindowBuilder::new()
        .with_title("CraftSphere 1.4.1 — Установщик")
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
    let webview_data_dir = env::temp_dir().join("CraftSphereInstallerWebView2");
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
        Err(first_err) => {
            let setup_path = env::temp_dir().join("MicrosoftEdgeWebview2Setup.exe");
            let install_res = fs::write(&setup_path, WEBVIEW2_BOOTSTRAPPER)
                .map_err(|e| format!("Не удалось распаковать WebView2: {e}"))
                .and_then(|_| {
                    Command::new(&setup_path)
                        .args(["/silent", "/install"])
                        .status()
                        .map_err(|e| format!("Не удалось запустить установщик WebView2: {e}"))
                });

            match install_res {
                Ok(_) => match build_webview(&mut web_context) {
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
            }
        }
    };

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;

        while let Ok(msg) = ipc_rx.try_recv() {
            match msg {
                IpcMsg::Drag | IpcMsg::Minimize | IpcMsg::Close => {}
                IpcMsg::BrowseDir => {
                    let p = proxy.clone();
                    thread::spawn(move || {
                        if let Some(folder) = rfd::FileDialog::new().pick_folder() {
                            let target = folder.join("CraftSphere");
                            let _ = p.send_event(UserEvent::PathPicked(target.display().to_string()));
                        }
                    });
                }
                IpcMsg::StartInstall {
                    install_dir,
                    desktop_shortcut,
                    start_menu,
                    install_radmin,
                } => {
                    let p = proxy.clone();
                    let dir = expand_env_path(&install_dir);
                    thread::spawn(move || {
                        let res = perform_install(
                            &dir,
                            desktop_shortcut,
                            start_menu,
                            install_radmin,
                            |progress, file, speed| {
                                let _ = p.send_event(UserEvent::Progress {
                                    progress,
                                    file: file.to_string(),
                                    speed: speed.to_string(),
                                });
                            },
                        );
                        match res {
                            Ok(()) => {
                                let _ = p.send_event(UserEvent::Done { ok: true, error: None });
                            }
                            Err(err) => {
                                let _ = p.send_event(UserEvent::Done {
                                    ok: false,
                                    error: Some(err),
                                });
                            }
                        }
                    });
                }
                IpcMsg::LaunchApp { install_dir } => {
                    let exe = expand_env_path(&install_dir).join("CraftSphere.exe");
                    if exe.exists() {
                        let _ = Command::new(exe).spawn();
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
                *control_flow = ControlFlow::Exit;
            }
            Event::UserEvent(UserEvent::Progress {
                progress,
                file,
                speed,
            }) => {
                if let Ok(json) = serde_json::to_string(&ProgressPayload {
                    progress,
                    file,
                    speed,
                }) {
                    let _ = webview.evaluate_script(&format!(
                        "window.__onInstallerProgress && window.__onInstallerProgress({json});"
                    ));
                }
            }
            Event::UserEvent(UserEvent::Done { ok, error }) => {
                let err_json = serde_json::to_string(&error).unwrap_or_else(|_| "null".into());
                let _ = webview.evaluate_script(&format!(
                    "window.__onInstallerDone && window.__onInstallerDone({ok}, {err_json});"
                ));
            }
            Event::UserEvent(UserEvent::PathPicked(path)) => {
                if let Ok(json) = serde_json::to_string(&path) {
                    let _ = webview.evaluate_script(&format!(
                        "window.__onInstallerPathPicked && window.__onInstallerPathPicked({json});"
                    ));
                }
            }
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                *control_flow = ControlFlow::Exit;
            }
            _ => {}
        }
    });
}
