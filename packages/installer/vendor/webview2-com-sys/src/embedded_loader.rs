use std::ffi::c_void;
use std::fs::{self, File};
use std::io::Write;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[cfg(target_arch = "x86_64")]
const EMBEDDED_DLL: &[u8] = include_bytes!("../x64/WebView2Loader.dll");
#[cfg(target_arch = "x86_64")]
const EXPECTED_SHA256: &str = "465a7ddfb3a0da4c3965daf2ad6ac7548513f42329b58aebc337311c10ea0a6f";

#[cfg(target_arch = "x86")]
const EMBEDDED_DLL: &[u8] = include_bytes!("../x86/WebView2Loader.dll");
#[cfg(target_arch = "x86")]
const EXPECTED_SHA256: &str = "cc2f661aac9c05646933f717e629a69be93d8d06803066289d6dc1105aac6cd2";

#[cfg(target_arch = "aarch64")]
const EMBEDDED_DLL: &[u8] = include_bytes!("../arm64/WebView2Loader.dll");
#[cfg(target_arch = "aarch64")]
const EXPECTED_SHA256: &str = "77152af4472dc7741901ba69ce3a670992546eb2f5eda3db7fee135ee0037de0";

const LOAD_WITH_ALTERED_SEARCH_PATH: u32 = 0x0000_0008;

#[link(name = "kernel32")]
extern "system" {
    fn LoadLibraryExW(lpLibFileName: *const u16, hFile: *mut c_void, dwFlags: u32) -> *mut c_void;
    fn GetProcAddress(hModule: *mut c_void, lpProcName: *const u8) -> *const c_void;
}

const E_FAIL: windows_core::HRESULT = windows_core::HRESULT(0x80004005u32 as i32);

/// Self-contained FIPS 180-4 SHA-256 (avoids pulling extra crates into webview2-com-sys).
fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = Vec::with_capacity(data.len() + 72);
    msg.extend_from_slice(data);
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    let mut w = [0u32; 64];
    for chunk in msg.chunks_exact(64) {
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = String::with_capacity(64);
    for word in h {
        use std::fmt::Write;
        let _ = write!(out, "{word:08x}");
    }
    out
}

fn verify_file_hash(path: &Path) -> bool {
    match fs::read(path) {
        Ok(bytes) => bytes.len() == EMBEDDED_DLL.len() && sha256_hex(&bytes) == EXPECTED_SHA256,
        Err(_) => false,
    }
}

fn runtime_dll_dir() -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .unwrap_or_else(std::env::temp_dir);
    base.join("CraftSphere").join("runtime").join(EXPECTED_SHA256)
}

fn ensure_verified_dll() -> Option<PathBuf> {
    if sha256_hex(EMBEDDED_DLL) != EXPECTED_SHA256 {
        return None;
    }

    let dir = runtime_dll_dir();
    if fs::create_dir_all(&dir).is_err() {
        return None;
    }

    let dll_path = dir.join("WebView2Loader.dll");
    if verify_file_hash(&dll_path) {
        return Some(dll_path);
    }

    let pid = std::process::id();
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp_path = dir.join(format!("WebView2Loader.dll.{pid}.{nonce}.tmp"));

    let mut file = File::create(&tmp_path).ok()?;
    if file.write_all(EMBEDDED_DLL).is_err() || file.sync_all().is_err() {
        drop(file);
        let _ = fs::remove_file(&tmp_path);
        return None;
    }
    drop(file);

    if !verify_file_hash(&tmp_path) {
        let _ = fs::remove_file(&tmp_path);
        return None;
    }

    if fs::rename(&tmp_path, &dll_path).is_err() {
        let _ = fs::remove_file(&tmp_path);
        // Another concurrent process may have atomically placed the exact verified DLL.
        if !verify_file_hash(&dll_path) {
            return None;
        }
    }

    if verify_file_hash(&dll_path) {
        Some(dll_path)
    } else {
        None
    }
}

fn get_module() -> Option<usize> {
    static HANDLE: Mutex<Option<usize>> = Mutex::new(None);
    let mut guard = HANDLE.lock().ok()?;
    if let Some(h) = *guard {
        return Some(h);
    }

    let dll_path = ensure_verified_dll()?;
    let wide: Vec<u16> = dll_path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    // Strictly load from verified absolute path inside %LOCALAPPDATA%\CraftSphere\runtime\<sha256>\.
    // Never fall back to LoadLibraryW("WebView2Loader.dll") which searches CWD (DLL hijacking).
    let h = unsafe { LoadLibraryExW(wide.as_ptr(), std::ptr::null_mut(), LOAD_WITH_ALTERED_SEARCH_PATH) };
    if h.is_null() {
        return None;
    }
    let addr = h as usize;
    *guard = Some(addr);
    Some(addr)
}

unsafe fn get_proc(name: &[u8]) -> Option<*const c_void> {
    let h = get_module()? as *mut c_void;
    let p = GetProcAddress(h, name.as_ptr());
    if p.is_null() { None } else { Some(p) }
}

pub unsafe fn compare_browser_versions(
    version1: windows_core::PCWSTR,
    version2: windows_core::PCWSTR,
    result: *mut i32,
) -> windows_core::HRESULT {
    type Fn = unsafe extern "system" fn(windows_core::PCWSTR, windows_core::PCWSTR, *mut i32) -> windows_core::HRESULT;
    match get_proc(b"CompareBrowserVersions\0") {
        Some(p) => {
            let f: Fn = std::mem::transmute(p);
            f(version1, version2, result)
        }
        None => E_FAIL,
    }
}

pub unsafe fn create_environment(
    handler: *mut c_void,
) -> windows_core::HRESULT {
    type Fn = unsafe extern "system" fn(*mut c_void) -> windows_core::HRESULT;
    match get_proc(b"CreateCoreWebView2Environment\0") {
        Some(p) => {
            let f: Fn = std::mem::transmute(p);
            f(handler)
        }
        None => E_FAIL,
    }
}

pub unsafe fn create_environment_with_options(
    browser_folder: windows_core::PCWSTR,
    user_data_folder: windows_core::PCWSTR,
    options: *mut c_void,
    handler: *mut c_void,
) -> windows_core::HRESULT {
    type Fn = unsafe extern "system" fn(
        windows_core::PCWSTR,
        windows_core::PCWSTR,
        *mut c_void,
        *mut c_void,
    ) -> windows_core::HRESULT;
    match get_proc(b"CreateCoreWebView2EnvironmentWithOptions\0") {
        Some(p) => {
            let f: Fn = std::mem::transmute(p);
            f(browser_folder, user_data_folder, options, handler)
        }
        None => E_FAIL,
    }
}

pub unsafe fn get_browser_version_string(
    browser_folder: windows_core::PCWSTR,
    version_info: *mut windows_core::PWSTR,
) -> windows_core::HRESULT {
    type Fn = unsafe extern "system" fn(windows_core::PCWSTR, *mut windows_core::PWSTR) -> windows_core::HRESULT;
    match get_proc(b"GetAvailableCoreWebView2BrowserVersionString\0") {
        Some(p) => {
            let f: Fn = std::mem::transmute(p);
            f(browser_folder, version_info)
        }
        None => E_FAIL,
    }
}

pub unsafe fn get_browser_version_string_with_options(
    browser_folder: windows_core::PCWSTR,
    options: *mut c_void,
    version_info: *mut windows_core::PWSTR,
) -> windows_core::HRESULT {
    type Fn = unsafe extern "system" fn(
        windows_core::PCWSTR,
        *mut c_void,
        *mut windows_core::PWSTR,
    ) -> windows_core::HRESULT;
    match get_proc(b"GetAvailableCoreWebView2BrowserVersionStringWithOptions\0") {
        Some(p) => {
            let f: Fn = std::mem::transmute(p);
            f(browser_folder, options, version_info)
        }
        None => E_FAIL,
    }
}
