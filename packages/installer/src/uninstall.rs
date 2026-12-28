#![windows_subsystem = "windows"]

mod win32;

use std::env;
use std::fs;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Duration;

use windows::core::PCWSTR;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::Graphics::Gdi::{COLOR_BTNFACE, HBRUSH};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW,
    GetSystemMetrics, LoadCursorW, MessageBoxW, PostQuitMessage, RegisterClassW, SendMessageW,
    ShowWindow, TranslateMessage, BM_GETCHECK, BM_SETCHECK, BS_AUTOCHECKBOX, BS_DEFPUSHBUTTON,
    BS_PUSHBUTTON, CW_USEDEFAULT, IDC_ARROW, MB_ICONERROR, MB_ICONINFORMATION,
    MB_ICONWARNING, MB_OK, MB_YESNO, IDYES, MSG, SM_CXSCREEN, SM_CYSCREEN, SW_SHOW,
    WM_CLOSE, WM_COMMAND, WM_DESTROY, WNDCLASSW, WS_CAPTION, WS_CHILD, WS_SYSMENU, WS_VISIBLE,
};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const ID_CHK_KEEP_DATA: usize = 101;
const ID_BTN_UNINSTALL: usize = 102;
const ID_BTN_CANCEL: usize = 103;
const BST_CHECKED_VAL: usize = 1;

static KEEP_DATA_CHOICE: AtomicBool = AtomicBool::new(true);
static CONFIRMED_UNINSTALL: AtomicBool = AtomicBool::new(false);
static mut CHK_HWND: HWND = HWND(std::ptr::null_mut());

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn msg_box(title: &str, text: &str, flags: windows::Win32::UI::WindowsAndMessaging::MESSAGEBOX_STYLE) -> i32 {
    let t = wide(title);
    let m = wide(text);
    unsafe { MessageBoxW(HWND::default(), PCWSTR(m.as_ptr()), PCWSTR(t.as_ptr()), flags).0 }
}

fn looks_like_craftsphere_dir(dir: &Path) -> bool {
    dir.join("CraftSphere.exe").exists()
        || dir.join("CraftSphere-Uninstall.exe").exists()
        || dir.join("resources").join("app.asar").exists()
        || dir.join("resources").join("app").exists()
}

fn is_preserved_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "servers" | "servers.json" | "app-settings.json" | "backups" | "server"
    ) || lower.starts_with("world")
}

fn resolve_install_dir(args: &[String]) -> Option<PathBuf> {
    for (i, a) in args.iter().enumerate() {
        if let Some(v) = a.strip_prefix("--dir=") {
            return Some(win32::expand_env_path(v));
        }
        if a == "--dir" {
            if let Some(next) = args.get(i + 1) {
                return Some(win32::expand_env_path(next));
            }
        }
    }
    if let Ok(exe) = env::current_exe() {
        if let Some(parent) = exe.parent() {
            if looks_like_craftsphere_dir(parent) {
                return Some(parent.to_path_buf());
            }
        }
    }
    win32::read_install_location_hkcu()
}

fn schedule_self_cleanup(self_exe: &Path, install_dir: &Path, remove_dir_if_empty: bool) {
    let self_s = self_exe.display().to_string().replace('"', "");
    let dir_s = install_dir.display().to_string().replace('"', "");
    let inner = if remove_dir_if_empty {
        format!("ping -n 2 127.0.0.1 >nul & del /f /q \"{self_s}\" & rmdir \"{dir_s}\" 2>nul")
    } else {
        format!("ping -n 2 127.0.0.1 >nul & del /f /q \"{self_s}\"")
    };
    let _ = Command::new("cmd.exe")
        .raw_arg(format!("/S /C \"{inner}\""))
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();
}

fn perform_uninstall(install_dir: &Path, keep_data: bool) -> Result<usize, String> {
    if win32::is_path_dangerous(install_dir) {
        return Err(format!(
            "Отказ: путь '{}' является системным или корневым каталогом.",
            install_dir.display()
        ));
    }
    if !install_dir.exists() {
        win32::remove_shortcuts();
        win32::delete_uninstall_hkcu();
        return Ok(0);
    }
    if !looks_like_craftsphere_dir(install_dir) {
        return Err(format!(
            "В папке '{}' не обнаружена установка CraftSphere.",
            install_dir.display()
        ));
    }

    win32::log_line(&format!(
        "Uninstalling CraftSphere from '{}' (keep_data={keep_data})",
        install_dir.display()
    ));

    let stopped = win32::stop_app_processes_in_dir(install_dir);
    if stopped > 0 {
        thread::sleep(Duration::from_millis(350));
    }

    win32::remove_shortcuts();
    win32::delete_uninstall_hkcu();

    let self_exe = env::current_exe().ok();
    let self_lower = self_exe
        .as_ref()
        .map(|p| p.to_string_lossy().to_ascii_lowercase());

    let mut removed = 0usize;
    let entries = fs::read_dir(install_dir)
        .map_err(|e| format!("Не удалось прочитать {}: {e}", install_dir.display()))?;

    for entry in entries.flatten() {
        let p = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if let Some(ref sl) = self_lower {
            if p.to_string_lossy().to_ascii_lowercase() == *sl {
                continue;
            }
        }
        if keep_data && is_preserved_name(&name) {
            continue;
        }
        let res = if p.is_dir() {
            fs::remove_dir_all(&p)
        } else {
            fs::remove_file(&p)
        };
        if res.is_ok() {
            removed += 1;
        } else if let Err(e) = res {
            win32::log_line(&format!("Uninstall failed to remove '{}': {e}", p.display()));
        }
    }

    // Remove runtime WebView2 cache inside %LOCALAPPDATA%\CraftSphere if full uninstall
    if !keep_data {
        if let Ok(la) = env::var("LOCALAPPDATA") {
            let rt = PathBuf::from(la).join("CraftSphere").join("runtime");
            if rt.exists() {
                let _ = fs::remove_dir_all(&rt);
            }
        }
    }

    if let Some(exe) = self_exe {
        if exe.parent().map(|p| p.to_string_lossy().to_ascii_lowercase())
            == Some(install_dir.to_string_lossy().to_ascii_lowercase())
        {
            schedule_self_cleanup(&exe, install_dir, !keep_data);
        } else if !keep_data {
            let _ = fs::remove_dir(install_dir);
        }
    }

    win32::log_line(&format!("Uninstall completed (removed entries={removed})"));
    Ok(removed)
}

unsafe extern "system" fn wnd_proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match msg {
        WM_COMMAND => {
            let id = wparam.0 & 0xffff;
            if id == ID_BTN_UNINSTALL {
                let checked = SendMessageW(CHK_HWND, BM_GETCHECK, WPARAM(0), LPARAM(0)).0
                    == BST_CHECKED_VAL as isize;
                KEEP_DATA_CHOICE.store(checked, Ordering::Relaxed);
                CONFIRMED_UNINSTALL.store(true, Ordering::Relaxed);
                let _ = DestroyWindow(hwnd);
                return LRESULT(0);
            }
            if id == ID_BTN_CANCEL {
                let _ = DestroyWindow(hwnd);
                return LRESULT(0);
            }
        }
        WM_CLOSE => {
            let _ = DestroyWindow(hwnd);
            return LRESULT(0);
        }
        WM_DESTROY => {
            PostQuitMessage(0);
            return LRESULT(0);
        }
        _ => {}
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

fn show_uninstall_dialog(install_dir: &Path) -> Option<bool> {
    let class_name = wide("CraftSphereUninstallWnd");
    let title = wide("Удаление CraftSphere");
    unsafe {
        let hinst = GetModuleHandleW(None).ok()?;
        let wc = WNDCLASSW {
            lpfnWndProc: Some(wnd_proc),
            hInstance: hinst.into(),
            lpszClassName: PCWSTR(class_name.as_ptr()),
            hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(),
            hbrBackground: HBRUSH((COLOR_BTNFACE.0 + 1) as *mut std::ffi::c_void),
            ..Default::default()
        };
        let _ = RegisterClassW(&wc);

        let width = 460;
        let height = 210;
        let sx = GetSystemMetrics(SM_CXSCREEN);
        let sy = GetSystemMetrics(SM_CYSCREEN);
        let x = if sx > width { (sx - width) / 2 } else { CW_USEDEFAULT };
        let y = if sy > height { (sy - height) / 2 } else { CW_USEDEFAULT };

        let hwnd = CreateWindowExW(
            Default::default(),
            PCWSTR(class_name.as_ptr()),
            PCWSTR(title.as_ptr()),
            WS_CAPTION | WS_SYSMENU | WS_VISIBLE,
            x,
            y,
            width,
            height,
            HWND::default(),
            None,
            hinst,
            None,
        )
        .ok()?;

        let label_cls = wide("STATIC");
        let btn_cls = wide("BUTTON");
        let desc = wide(&format!(
            "Будет удалено приложение CraftSphere из:\n{}",
            install_dir.display()
        ));
        let _ = CreateWindowExW(
            Default::default(),
            PCWSTR(label_cls.as_ptr()),
            PCWSTR(desc.as_ptr()),
            WS_CHILD | WS_VISIBLE,
            20,
            18,
            405,
            44,
            hwnd,
            None,
            hinst,
            None,
        );

        let chk_text = wide("Сохранить миры и настройки серверов (servers/)");
        CHK_HWND = CreateWindowExW(
            Default::default(),
            PCWSTR(btn_cls.as_ptr()),
            PCWSTR(chk_text.as_ptr()),
            WS_CHILD | WS_VISIBLE | windows::Win32::UI::WindowsAndMessaging::WINDOW_STYLE(BS_AUTOCHECKBOX as u32),
            20,
            74,
            405,
            26,
            hwnd,
            windows::Win32::UI::WindowsAndMessaging::HMENU(ID_CHK_KEEP_DATA as *mut std::ffi::c_void),
            hinst,
            None,
        )
        .ok()?;
        let _ = SendMessageW(CHK_HWND, BM_SETCHECK, WPARAM(BST_CHECKED_VAL), LPARAM(0));

        let del_text = wide("Удалить");
        let _ = CreateWindowExW(
            Default::default(),
            PCWSTR(btn_cls.as_ptr()),
            PCWSTR(del_text.as_ptr()),
            WS_CHILD | WS_VISIBLE | windows::Win32::UI::WindowsAndMessaging::WINDOW_STYLE(BS_DEFPUSHBUTTON as u32),
            224,
            122,
            100,
            32,
            hwnd,
            windows::Win32::UI::WindowsAndMessaging::HMENU(ID_BTN_UNINSTALL as *mut std::ffi::c_void),
            hinst,
            None,
        );

        let cancel_text = wide("Отмена");
        let _ = CreateWindowExW(
            Default::default(),
            PCWSTR(btn_cls.as_ptr()),
            PCWSTR(cancel_text.as_ptr()),
            WS_CHILD | WS_VISIBLE | windows::Win32::UI::WindowsAndMessaging::WINDOW_STYLE(BS_PUSHBUTTON as u32),
            334,
            122,
            96,
            32,
            hwnd,
            windows::Win32::UI::WindowsAndMessaging::HMENU(ID_BTN_CANCEL as *mut std::ffi::c_void),
            hinst,
            None,
        );

        let _ = ShowWindow(hwnd, SW_SHOW);
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, HWND::default(), 0, 0).as_bool() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }

        if CONFIRMED_UNINSTALL.load(Ordering::Relaxed) {
            Some(KEEP_DATA_CHOICE.load(Ordering::Relaxed))
        } else {
            None
        }
    }
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.iter().any(|a| a == "--help" || a == "-h" || a == "/?") {
        msg_box(
            "CraftSphere Uninstaller",
            "Флаги:\n--silent / /S — тихое удаление\n--keep-data — сохранить миры и servers/\n--dir=<путь> — путь установки",
            MB_OK | MB_ICONINFORMATION,
        );
        return;
    }

    let silent = args
        .iter()
        .any(|a| a == "--silent" || a == "/S" || a == "/VERYSILENT");
    let keep_data_flag = args.iter().any(|a| a == "--keep-data");

    let Some(install_dir) = resolve_install_dir(&args) else {
        if !silent {
            msg_box(
                "Удаление CraftSphere",
                "Не удалось определить каталог установки CraftSphere.",
                MB_OK | MB_ICONERROR,
            );
        }
        win32::log_line("Uninstall aborted: could not determine install_dir");
        std::process::exit(1);
    };

    let keep_data = if silent {
        keep_data_flag
    } else {
        match show_uninstall_dialog(&install_dir) {
            Some(k) => k,
            None => return,
        }
    };

    if !silent && !keep_data {
        let confirm = msg_box(
            "Подтверждение удаления",
            "Все файлы приложения, включая миры и папку servers/ внутри каталога установки, будут удалены. Продолжить?",
            MB_YESNO | MB_ICONWARNING,
        );
        if confirm != IDYES.0 {
            return;
        }
    }

    match perform_uninstall(&install_dir, keep_data) {
        Ok(_) => {
            if !silent {
                let text = if keep_data {
                    "CraftSphere удалён. Миры и настройки серверов сохранены."
                } else {
                    "CraftSphere полностью удалён."
                };
                msg_box("Удаление завершено", text, MB_OK | MB_ICONINFORMATION);
            }
            std::process::exit(0);
        }
        Err(e) => {
            win32::log_line(&format!("Uninstall error: {e}"));
            if !silent {
                msg_box("Ошибка удаления", &e, MB_OK | MB_ICONERROR);
            }
            std::process::exit(1);
        }
    }
}
