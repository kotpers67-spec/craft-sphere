#![allow(dead_code)]

use sha2::{Digest, Sha256};
use std::env;
use std::ffi::c_void;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::ptr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use windows::core::{Interface, GUID, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, HANDLE, MAX_PATH};
use windows::Win32::Networking::WinHttp::{
    WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest, WinHttpQueryHeaders,
    WinHttpReadData, WinHttpReceiveResponse, WinHttpSendRequest, WinHttpSetOption,
    WinHttpSetTimeouts, WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_FLAG_SECURE,
    WINHTTP_OPTION_REDIRECT_POLICY, WINHTTP_OPTION_REDIRECT_POLICY_NEVER,
    WINHTTP_QUERY_CONTENT_LENGTH, WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_QUERY_LOCATION,
    WINHTTP_QUERY_STATUS_CODE,
};
use windows::Win32::Security::Cryptography::{
    CertCloseStore, CertFreeCertificateContext, CertGetNameStringW, CryptMsgClose,
    CryptQueryObject, CERT_NAME_SIMPLE_DISPLAY_TYPE, CERT_QUERY_CONTENT_FLAG_PKCS7_SIGNED_EMBED,
    CERT_QUERY_CONTENT_TYPE, CERT_QUERY_ENCODING_TYPE, CERT_QUERY_FORMAT_FLAG_BINARY,
    CERT_QUERY_FORMAT_TYPE, CERT_QUERY_OBJECT_FILE, CMSG_SIGNER_INFO, CMSG_SIGNER_INFO_PARAM,
    CryptMsgGetParam,
};
use windows::Win32::Security::WinTrust::{
    WinVerifyTrust, WINTRUST_ACTION_GENERIC_VERIFY_V2, WINTRUST_DATA, WINTRUST_DATA_0,
    WINTRUST_FILE_INFO, WTD_CHOICE_FILE, WTD_REVOKE_NONE, WTD_STATEACTION_CLOSE,
    WTD_STATEACTION_VERIFY, WTD_UI_NONE,
};
use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, IPersistFile,
    CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
};
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::Environment::ExpandEnvironmentStringsW;
use windows::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteTreeW, RegOpenKeyExW, RegQueryValueExW,
    RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ, KEY_WRITE, REG_DWORD, REG_OPTION_NON_VOLATILE,
    REG_SZ,
};
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, TerminateProcess, WaitForSingleObject,
    PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE,
};
use windows::Win32::UI::Shell::{
    FOLDERID_Desktop, FOLDERID_Programs, IShellLinkW, SHGetKnownFolderPath, ShellLink,
    KF_FLAG_DEFAULT,
};

pub const UNINSTALL_REG_SUBKEY: &str =
    r"Software\Microsoft\Windows\CurrentVersion\Uninstall\CraftSphere";

pub const RADMIN_OFFICIAL_URL: &str =
    "https://download.radmin-vpn.com/download/files/Radmin_VPN_1.4.4642.1.exe";
pub const RADMIN_EXPECTED_SHA256: &str =
    "8ca04d27ef8c28e0edac3b740ebe7fb8839b4794752a0d359ae18de22fc6be35";
pub const RADMIN_EXPECTED_SIGNER: &str = "Famatech";

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn path_to_wide_null(p: &Path) -> Vec<u16> {
    p.as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

pub fn log_line(msg: &str) {
    let base = env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(env::temp_dir);
    let dir = base.join("CraftSphere");
    let _ = fs::create_dir_all(&dir);
    let log_path = dir.join("install.log");
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&log_path) {
        let _ = writeln!(f, "[{ts}] {msg}");
    }
}

/// Expands ALL Windows environment variables (`%LOCALAPPDATA%`, `%USERPROFILE%`, `%APPDATA%`, etc.)
/// using `ExpandEnvironmentStringsW`.
pub fn expand_env_path(raw: &str) -> PathBuf {
    let trimmed = raw.trim().trim_matches('"');
    if trimmed.is_empty() {
        return PathBuf::new();
    }
    let src = to_wide_null(trimmed);
    let needed = unsafe { ExpandEnvironmentStringsW(PCWSTR(src.as_ptr()), None) };
    if needed == 0 || needed > 32768 {
        return PathBuf::from(trimmed);
    }
    let mut buf = vec![0u16; needed as usize];
    let written = unsafe { ExpandEnvironmentStringsW(PCWSTR(src.as_ptr()), Some(&mut buf)) };
    if written == 0 {
        return PathBuf::from(trimmed);
    }
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    PathBuf::from(String::from_utf16_lossy(&buf[..end]))
}

/// Returns free bytes available to the calling user on the volume containing `path`.
pub fn get_disk_free_bytes(path: &Path) -> Option<u64> {
    let expanded = if path.as_os_str().is_empty() {
        return None;
    } else {
        path.to_path_buf()
    };
    let mut probe = expanded.as_path();
    while !probe.exists() {
        match probe.parent() {
            Some(p) if !p.as_os_str().is_empty() => probe = p,
            _ => break,
        }
    }
    let wide = path_to_wide_null(probe);
    let mut free_avail: u64 = 0;
    let res = unsafe {
        GetDiskFreeSpaceExW(
            PCWSTR(wide.as_ptr()),
            Some(&mut free_avail),
            None,
            None,
        )
    };
    if res.is_ok() {
        Some(free_avail)
    } else {
        None
    }
}

/// Tests whether we can create and delete a probe file inside `dir` (or its first existing parent).
pub fn check_dir_writable(dir: &Path) -> bool {
    if dir.as_os_str().is_empty() || !dir.is_absolute() {
        return false;
    }
    let mut probe = dir;
    while !probe.exists() {
        match probe.parent() {
            Some(p) if !p.as_os_str().is_empty() => probe = p,
            _ => return false,
        }
    }
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let test_file = probe.join(format!(".cs_write_probe_{}_{}", std::process::id(), nonce));
    match OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&test_file)
    {
        Ok(f) => {
            drop(f);
            let _ = fs::remove_file(&test_file);
            true
        }
        Err(_) => false,
    }
}

pub fn is_path_dangerous(path: &Path) -> bool {
    let s = path.to_string_lossy().replace('/', "\\");
    let lower = s.trim_end_matches('\\').to_ascii_lowercase();
    if lower.is_empty() || !path.is_absolute() {
        return true;
    }
    // Drive roots like "C:" or "C:\"
    if lower.len() <= 2 && lower.ends_with(':') {
        return true;
    }
    for env_var in [
        "WINDIR",
        "SYSTEMROOT",
        "PROGRAMFILES",
        "PROGRAMFILES(X86)",
        "PROGRAMDATA",
        "USERPROFILE",
        "LOCALAPPDATA",
        "APPDATA",
    ] {
        if let Ok(v) = env::var(env_var) {
            let vl = v.trim_end_matches('\\').to_ascii_lowercase();
            if lower == vl {
                return true;
            }
        }
    }
    if lower == r"c:\users" || lower == r"c:\windows\system32" {
        return true;
    }
    false
}

/// Terminates ONLY processes whose executable path starts inside `install_dir`.
/// Never kills unrelated CraftSphere instances or system processes.
pub fn stop_app_processes_in_dir(install_dir: &Path) -> usize {
    let prefix = install_dir
        .to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase()
        + "\\";
    let my_pid = std::process::id();
    let mut stopped = 0usize;

    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return 0;
        };
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        if Process32FirstW(snap, &mut entry).is_ok() {
            loop {
                let pid = entry.th32ProcessID;
                if pid != 0 && pid != my_pid {
                    if let Ok(proc_h) = OpenProcess(
                        PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE | PROCESS_SYNCHRONIZE,
                        false,
                        pid,
                    ) {
                        let mut name_buf = [0u16; MAX_PATH as usize * 4];
                        let mut len = name_buf.len() as u32;
                        if QueryFullProcessImageNameW(
                            proc_h,
                            PROCESS_NAME_WIN32,
                            PWSTR(name_buf.as_mut_ptr()),
                            &mut len,
                        )
                        .is_ok()
                        {
                            let exe_path = String::from_utf16_lossy(&name_buf[..len as usize])
                                .replace('/', "\\")
                                .to_ascii_lowercase();
                            if exe_path.starts_with(&prefix) {
                                let _ = TerminateProcess(proc_h, 0);
                                let _ = WaitForSingleObject(proc_h, 3000);
                                stopped += 1;
                            }
                        }
                        let _ = CloseHandle(proc_h);
                    }
                }
                if Process32NextW(snap, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);
    }
    stopped
}

fn known_folder_path(folder_id: &GUID) -> Option<PathBuf> {
    unsafe {
        let pwstr = SHGetKnownFolderPath(folder_id, KF_FLAG_DEFAULT, HANDLE::default()).ok()?;
        let mut len = 0usize;
        while *pwstr.0.add(len) != 0 {
            len += 1;
        }
        let s = String::from_utf16_lossy(std::slice::from_raw_parts(pwstr.0, len));
        CoTaskMemFree(Some(pwstr.0 as *const c_void));
        if s.is_empty() {
            None
        } else {
            Some(PathBuf::from(s))
        }
    }
}

pub fn get_desktop_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    let mut push_unique = |p: PathBuf| {
        let key = p.to_string_lossy().to_ascii_lowercase();
        if p.exists() && !dirs.iter().any(|d| d.to_string_lossy().to_ascii_lowercase() == key) {
            dirs.push(p);
        }
    };

    if let Some(d) = known_folder_path(&FOLDERID_Desktop) {
        push_unique(d);
    }
    if let Ok(profile) = env::var("USERPROFILE") {
        push_unique(PathBuf::from(&profile).join("Desktop"));
        push_unique(PathBuf::from(&profile).join("OneDrive").join("Desktop"));
    }
    for var in ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"] {
        if let Ok(root) = env::var(var) {
            push_unique(PathBuf::from(root).join("Desktop"));
        }
    }
    dirs
}

pub fn get_start_menu_dir() -> Option<PathBuf> {
    known_folder_path(&FOLDERID_Programs).or_else(|| {
        env::var("APPDATA")
            .ok()
            .map(|a| PathBuf::from(a).join(r"Microsoft\Windows\Start Menu\Programs"))
    })
}

/// Creates a Windows `.lnk` shortcut directly via COM `IShellLinkW` (full Unicode, zero PowerShell).
pub fn create_shortcut(target: &Path, lnk_path: &Path, description: &str) -> Result<(), String> {
    if let Some(parent) = lnk_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Не удалось создать папку ярлыка {}: {e}", parent.display()))?;
    }
    unsafe {
        let hr_init = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let need_uninit = hr_init.is_ok();
        let res = (|| -> Result<(), String> {
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)
                .map_err(|e| format!("CoCreateInstance(ShellLink): {e}"))?;
            let target_w = path_to_wide_null(target);
            link.SetPath(PCWSTR(target_w.as_ptr()))
                .map_err(|e| format!("SetPath: {e}"))?;
            let work_dir = target.parent().unwrap_or(target);
            let work_w = path_to_wide_null(work_dir);
            link.SetWorkingDirectory(PCWSTR(work_w.as_ptr()))
                .map_err(|e| format!("SetWorkingDirectory: {e}"))?;
            link.SetIconLocation(PCWSTR(target_w.as_ptr()), 0)
                .map_err(|e| format!("SetIconLocation: {e}"))?;
            let desc_w = to_wide_null(description);
            let _ = link.SetDescription(PCWSTR(desc_w.as_ptr()));
            let persist: IPersistFile = link
                .cast()
                .map_err(|e| format!("QueryInterface(IPersistFile): {e}"))?;
            let lnk_w = path_to_wide_null(lnk_path);
            persist
                .Save(PCWSTR(lnk_w.as_ptr()), true)
                .map_err(|e| format!("IPersistFile::Save({}): {e}", lnk_path.display()))?;
            Ok(())
        })();
        if need_uninit {
            CoUninitialize();
        }
        res
    }
}

pub fn remove_shortcuts() {
    for dir in get_desktop_dirs() {
        let lnk = dir.join("CraftSphere.lnk");
        if lnk.exists() {
            let _ = fs::remove_file(&lnk);
        }
    }
    if let Some(programs) = get_start_menu_dir() {
        let folder = programs.join("CraftSphere");
        let lnk = folder.join("CraftSphere.lnk");
        if lnk.exists() {
            let _ = fs::remove_file(&lnk);
        }
        if folder.exists() {
            let _ = fs::remove_dir(&folder);
        }
    }
}

fn reg_set_sz(hkey: HKEY, name: &str, value: &str) -> Result<(), String> {
    let name_w = to_wide_null(name);
    let val_w = to_wide_null(value);
    let bytes = unsafe {
        std::slice::from_raw_parts(val_w.as_ptr() as *const u8, val_w.len() * 2)
    };
    let status = unsafe { RegSetValueExW(hkey, PCWSTR(name_w.as_ptr()), 0, REG_SZ, Some(bytes)) };
    if status.is_ok() {
        Ok(())
    } else {
        Err(format!("RegSetValueExW({name}) failed: {status:?}"))
    }
}

fn reg_set_dword(hkey: HKEY, name: &str, value: u32) -> Result<(), String> {
    let name_w = to_wide_null(name);
    let bytes = value.to_le_bytes();
    let status = unsafe { RegSetValueExW(hkey, PCWSTR(name_w.as_ptr()), 0, REG_DWORD, Some(&bytes)) };
    if status.is_ok() {
        Ok(())
    } else {
        Err(format!("RegSetValueExW({name}) failed: {status:?}"))
    }
}

pub fn register_uninstall_hkcu(
    install_dir: &Path,
    version: &str,
    estimated_kb: u32,
) -> Result<(), String> {
    let key_w = to_wide_null(UNINSTALL_REG_SUBKEY);
    let mut hkey = HKEY::default();
    let status = unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(key_w.as_ptr()),
            0,
            PCWSTR::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            None,
            &mut hkey,
            None,
        )
    };
    if status.is_err() {
        return Err(format!("RegCreateKeyExW failed: {status:?}"));
    }

    let exe = install_dir.join("CraftSphere.exe");
    let uninstaller = install_dir.join("CraftSphere-Uninstall.exe");
    let uninstall_cmd = format!("\"{}\"", uninstaller.display());
    let quiet_cmd = format!("\"{}\" --silent", uninstaller.display());

    let res = (|| {
        reg_set_sz(hkey, "DisplayName", &format!("CraftSphere {version}"))?;
        reg_set_sz(hkey, "DisplayVersion", version)?;
        reg_set_sz(hkey, "Publisher", "CraftSphere Team")?;
        reg_set_sz(hkey, "InstallLocation", &install_dir.display().to_string())?;
        reg_set_sz(hkey, "DisplayIcon", &format!("{},0", exe.display()))?;
        reg_set_sz(hkey, "UninstallString", &uninstall_cmd)?;
        reg_set_sz(hkey, "QuietUninstallString", &quiet_cmd)?;
        reg_set_dword(hkey, "EstimatedSize", estimated_kb)?;
        reg_set_dword(hkey, "NoModify", 1)?;
        reg_set_dword(hkey, "NoRepair", 1)?;
        Ok(())
    })();

    unsafe {
        let _ = RegCloseKey(hkey);
    }
    res
}

pub fn read_install_location_hkcu() -> Option<PathBuf> {
    let key_w = to_wide_null(UNINSTALL_REG_SUBKEY);
    let mut hkey = HKEY::default();
    let status = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(key_w.as_ptr()),
            0,
            KEY_READ,
            &mut hkey,
        )
    };
    if status.is_err() {
        return None;
    }
    let val_name = to_wide_null("InstallLocation");
    let mut buf = vec![0u16; 1024];
    let mut size = (buf.len() * 2) as u32;
    let mut reg_type = REG_SZ;
    let st = unsafe {
        RegQueryValueExW(
            hkey,
            PCWSTR(val_name.as_ptr()),
            None,
            Some(&mut reg_type),
            Some(buf.as_mut_ptr() as *mut u8),
            Some(&mut size),
        )
    };
    unsafe {
        let _ = RegCloseKey(hkey);
    }
    if st.is_err() || reg_type != REG_SZ {
        return None;
    }
    let u16_len = (size as usize) / 2;
    let end = buf[..u16_len.min(buf.len())]
        .iter()
        .position(|&c| c == 0)
        .unwrap_or(u16_len.min(buf.len()));
    let s = String::from_utf16_lossy(&buf[..end]);
    if s.is_empty() {
        None
    } else {
        Some(PathBuf::from(s))
    }
}

pub fn delete_uninstall_hkcu() {
    let key_w = to_wide_null(UNINSTALL_REG_SUBKEY);
    unsafe {
        let _ = RegDeleteTreeW(HKEY_CURRENT_USER, PCWSTR(key_w.as_ptr()));
    }
}

/// Checks Windows Authenticode signature via `WinVerifyTrust`.
/// Optionally verifies that the signer's simple display name contains `expected_signer`.
pub fn verify_authenticode(file_path: &Path, expected_signer: Option<&str>) -> Result<String, String> {
    let wide = path_to_wide_null(file_path);
    let mut file_info = WINTRUST_FILE_INFO {
        cbStruct: std::mem::size_of::<WINTRUST_FILE_INFO>() as u32,
        pcwszFilePath: PCWSTR(wide.as_ptr()),
        hFile: HANDLE::default(),
        pgKnownSubject: ptr::null_mut(),
    };
    let mut trust_data = WINTRUST_DATA {
        cbStruct: std::mem::size_of::<WINTRUST_DATA>() as u32,
        dwUIChoice: WTD_UI_NONE,
        fdwRevocationChecks: WTD_REVOKE_NONE,
        dwUnionChoice: WTD_CHOICE_FILE,
        Anonymous: WINTRUST_DATA_0 {
            pFile: &mut file_info,
        },
        dwStateAction: WTD_STATEACTION_VERIFY,
        ..Default::default()
    };
    let mut action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    let status = unsafe {
        WinVerifyTrust(
            windows::Win32::Foundation::HWND::default(),
            &mut action,
            &mut trust_data as *mut _ as *mut c_void,
        )
    };
    trust_data.dwStateAction = WTD_STATEACTION_CLOSE;
    unsafe {
        let _ = WinVerifyTrust(
            windows::Win32::Foundation::HWND::default(),
            &mut action,
            &mut trust_data as *mut _ as *mut c_void,
        );
    }

    if status != 0 {
        return Err(format!("Подпись Authenticode недействительна (0x{status:08X})"));
    }

    let signer = extract_authenticode_signer(file_path).unwrap_or_default();
    if let Some(expected) = expected_signer {
        if !signer.to_ascii_lowercase().contains(&expected.to_ascii_lowercase()) {
            return Err(format!(
                "Неожиданный издатель подписи: '{signer}' (ожидался '{expected}')"
            ));
        }
    }
    Ok(signer)
}

fn extract_authenticode_signer(file_path: &Path) -> Option<String> {
    let wide = path_to_wide_null(file_path);
    let mut encoding = CERT_QUERY_ENCODING_TYPE::default();
    let mut content_type = CERT_QUERY_CONTENT_TYPE::default();
    let mut format_type = CERT_QUERY_FORMAT_TYPE::default();
    let mut store = windows::Win32::Security::Cryptography::HCERTSTORE::default();
    let mut hmsg: *mut c_void = ptr::null_mut();

    unsafe {
        let ok = CryptQueryObject(
            CERT_QUERY_OBJECT_FILE,
            wide.as_ptr() as *const c_void,
            CERT_QUERY_CONTENT_FLAG_PKCS7_SIGNED_EMBED,
            CERT_QUERY_FORMAT_FLAG_BINARY,
            0,
            Some(&mut encoding),
            Some(&mut content_type),
            Some(&mut format_type),
            Some(&mut store),
            Some(&mut hmsg),
            None,
        );
        if ok.is_err() || hmsg.is_null() {
            return None;
        }
        let mut signer_len = 0u32;
        let _ = CryptMsgGetParam(hmsg, CMSG_SIGNER_INFO_PARAM, 0, None, &mut signer_len);
        if signer_len == 0 {
            let _ = CryptMsgClose(Some(hmsg));
            let _ = CertCloseStore(store, 0);
            return None;
        }
        let mut buf = vec![0u8; signer_len as usize];
        if CryptMsgGetParam(
            hmsg,
            CMSG_SIGNER_INFO_PARAM,
            0,
            Some(buf.as_mut_ptr() as *mut c_void),
            &mut signer_len,
        )
        .is_err()
        {
            let _ = CryptMsgClose(Some(hmsg));
            let _ = CertCloseStore(store, 0);
            return None;
        }
        let signer_info = &*(buf.as_ptr() as *const CMSG_SIGNER_INFO);
        let mut cert_info = windows::Win32::Security::Cryptography::CERT_INFO {
            Issuer: signer_info.Issuer.clone(),
            SerialNumber: signer_info.SerialNumber.clone(),
            ..Default::default()
        };
        let cert_ctx = windows::Win32::Security::Cryptography::CertFindCertificateInStore(
            store,
            windows::Win32::Security::Cryptography::X509_ASN_ENCODING
                | windows::Win32::Security::Cryptography::PKCS_7_ASN_ENCODING,
            0,
            windows::Win32::Security::Cryptography::CERT_FIND_SUBJECT_CERT,
            Some(&mut cert_info as *mut _ as *const c_void),
            None,
        );
        let name = if !cert_ctx.is_null() {
            let mut name_buf = [0u16; 256];
            let n = CertGetNameStringW(
                cert_ctx,
                CERT_NAME_SIMPLE_DISPLAY_TYPE,
                0,
                None,
                Some(&mut name_buf),
            );
            let _ = CertFreeCertificateContext(Some(cert_ctx));
            if n > 1 {
                Some(String::from_utf16_lossy(&name_buf[..(n - 1) as usize]))
            } else {
                None
            }
        } else {
            None
        };
        let _ = CryptMsgClose(Some(hmsg));
        let _ = CertCloseStore(store, 0);
        name
    }
}

fn parse_https_url(url: &str) -> Result<(String, u16, String), String> {
    let rest = url
        .strip_prefix("https://")
        .ok_or_else(|| "Разрешена только загрузка по HTTPS.".to_string())?;
    let (host_port, path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], rest[idx..].to_string()),
        None => (rest, "/".to_string()),
    };
    let (host, port) = match host_port.rsplit_once(':') {
        Some((h, p)) => (
            h.to_string(),
            p.parse::<u16>().map_err(|_| "Некорректный порт URL".to_string())?,
        ),
        None => (host_port.to_string(), 443),
    };
    Ok((host, port, path))
}

fn is_allowed_radmin_host(host: &str) -> bool {
    let h = host.to_ascii_lowercase();
    h == "radmin-vpn.com" || h.ends_with(".radmin-vpn.com")
}

/// Downloads official Radmin VPN over HTTPS using native WinHTTP (zero TLS crate bloat),
/// restricts redirects to `*.radmin-vpn.com`, verifies exact SHA-256 and Authenticode signer.
pub fn download_radmin_vpn(
    dest_path: &Path,
    cancel: &AtomicBool,
    mut on_progress: impl FnMut(f64, u64, u64),
) -> Result<(), String> {
    let mut current_url = RADMIN_OFFICIAL_URL.to_string();
    let agent = HSTRING::from("CraftSphere-Installer/1.5.0");

    unsafe {
        let session = WinHttpOpen(
            &agent,
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
            PCWSTR::null(),
            PCWSTR::null(),
            0,
        );
        if session.is_null() {
            return Err("Не удалось инициализировать WinHTTP.".into());
        }
        let _ = WinHttpSetTimeouts(session, 15000, 15000, 30000, 60000);

        let result = (|| -> Result<(), String> {
            for _hop in 0..5 {
                let (host, port, path) = parse_https_url(&current_url)?;
                if !is_allowed_radmin_host(&host) {
                    return Err(format!("Недопустимый домен редиректа: {host}"));
                }
                let host_h = HSTRING::from(host.as_str());
                let path_h = HSTRING::from(path.as_str());
                let verb_h = HSTRING::from("GET");

                let connect = WinHttpConnect(session, &host_h, port, 0);
                if connect.is_null() {
                    return Err(format!("Не удалось подключиться к {host}"));
                }

                let req = WinHttpOpenRequest(
                    connect,
                    &verb_h,
                    &path_h,
                    PCWSTR::null(),
                    PCWSTR::null(),
                    ptr::null(),
                    WINHTTP_FLAG_SECURE,
                );
                if req.is_null() {
                    let _ = WinHttpCloseHandle(connect);
                    return Err("Не удалось создать HTTPS-запрос.".into());
                }

                let no_redirect: u32 = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
                let _ = WinHttpSetOption(
                    Some(req),
                    WINHTTP_OPTION_REDIRECT_POLICY,
                    Some(&no_redirect.to_le_bytes()),
                );

                let sent = WinHttpSendRequest(req, None, None, 0, 0, 0);
                if sent.is_err() || WinHttpReceiveResponse(req, ptr::null_mut()).is_err() {
                    let _ = WinHttpCloseHandle(req);
                    let _ = WinHttpCloseHandle(connect);
                    return Err("Ошибка HTTPS-соединения с сервером Radmin VPN.".into());
                }

                let mut status_code: u32 = 0;
                let mut status_size: u32 = std::mem::size_of::<u32>() as u32;
                let _ = WinHttpQueryHeaders(
                    req,
                    WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                    PCWSTR::null(),
                    Some(&mut status_code as *mut _ as *mut c_void),
                    &mut status_size,
                    ptr::null_mut(),
                );

                if (300..400).contains(&status_code) {
                    let mut loc_buf = [0u16; 1024];
                    let mut loc_bytes = (loc_buf.len() * 2) as u32;
                    if WinHttpQueryHeaders(
                        req,
                        WINHTTP_QUERY_LOCATION,
                        PCWSTR::null(),
                        Some(loc_buf.as_mut_ptr() as *mut c_void),
                        &mut loc_bytes,
                        ptr::null_mut(),
                    )
                    .is_ok()
                    {
                        let len = (loc_bytes as usize) / 2;
                        let loc = String::from_utf16_lossy(&loc_buf[..len.min(loc_buf.len())])
                            .trim_matches('\0')
                            .to_string();
                        let _ = WinHttpCloseHandle(req);
                        let _ = WinHttpCloseHandle(connect);
                        current_url = loc;
                        continue;
                    }
                    let _ = WinHttpCloseHandle(req);
                    let _ = WinHttpCloseHandle(connect);
                    return Err(format!("Редирект HTTP {status_code} без заголовка Location."));
                }

                if status_code != 200 {
                    let _ = WinHttpCloseHandle(req);
                    let _ = WinHttpCloseHandle(connect);
                    return Err(format!("Сервер Radmin VPN вернул HTTP {status_code}."));
                }

                let mut content_len: u32 = 0;
                let mut cl_size: u32 = std::mem::size_of::<u32>() as u32;
                let _ = WinHttpQueryHeaders(
                    req,
                    WINHTTP_QUERY_CONTENT_LENGTH | WINHTTP_QUERY_FLAG_NUMBER,
                    PCWSTR::null(),
                    Some(&mut content_len as *mut _ as *mut c_void),
                    &mut cl_size,
                    ptr::null_mut(),
                );
                let total_expected = content_len as u64;

                if let Some(parent) = dest_path.parent() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                let mut file = File::create(dest_path)
                    .map_err(|e| format!("Не удалось создать временный файл RadminVPN: {e}"))?;
                let mut hasher = Sha256::new();
                let mut buf = vec![0u8; 64 * 1024];
                let mut received: u64 = 0;

                loop {
                    if cancel.load(Ordering::Relaxed) {
                        drop(file);
                        let _ = fs::remove_file(dest_path);
                        let _ = WinHttpCloseHandle(req);
                        let _ = WinHttpCloseHandle(connect);
                        return Err("CANCELLED".into());
                    }
                    let mut read_bytes: u32 = 0;
                    let ok = WinHttpReadData(
                        req,
                        buf.as_mut_ptr() as *mut c_void,
                        buf.len() as u32,
                        &mut read_bytes,
                    );
                    if ok.is_err() {
                        drop(file);
                        let _ = fs::remove_file(dest_path);
                        let _ = WinHttpCloseHandle(req);
                        let _ = WinHttpCloseHandle(connect);
                        return Err("Ошибка чтения потока загрузки Radmin VPN.".into());
                    }
                    if read_bytes == 0 {
                        break;
                    }
                    let slice = &buf[..read_bytes as usize];
                    file.write_all(slice).map_err(|e| {
                        let _ = fs::remove_file(dest_path);
                        format!("Ошибка записи RadminVPN: {e}")
                    })?;
                    hasher.update(slice);
                    received += read_bytes as u64;
                    if received > 100 * 1024 * 1024 {
                        drop(file);
                        let _ = fs::remove_file(dest_path);
                        let _ = WinHttpCloseHandle(req);
                        let _ = WinHttpCloseHandle(connect);
                        return Err("Превышен допустимый размер RadminVPN.exe.".into());
                    }
                    let frac = if total_expected > 0 {
                        (received as f64 / total_expected as f64).min(1.0)
                    } else {
                        0.5
                    };
                    on_progress(frac, received, total_expected);
                }

                file.flush().map_err(|e| e.to_string())?;
                drop(file);
                let _ = WinHttpCloseHandle(req);
                let _ = WinHttpCloseHandle(connect);

                let digest = hex::encode(hasher.finalize());
                if digest != RADMIN_EXPECTED_SHA256 {
                    let _ = fs::remove_file(dest_path);
                    return Err(format!(
                        "SHA-256 RadminVPN.exe не совпал ({digest} != {RADMIN_EXPECTED_SHA256})."
                    ));
                }

                if let Err(e) = verify_authenticode(dest_path, Some(RADMIN_EXPECTED_SIGNER)) {
                    let _ = fs::remove_file(dest_path);
                    return Err(format!("Проверка подписи RadminVPN.exe не пройдена: {e}"));
                }
                return Ok(());
            }
            Err("Слишком много редиректов при загрузке Radmin VPN.".into())
        })();

        let _ = WinHttpCloseHandle(session);
        result
    }
}
