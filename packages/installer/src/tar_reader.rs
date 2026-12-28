use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, BufWriter, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

const BLOCK_SIZE: usize = 512;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EntryKind {
    File,
    Dir,
    Other(u8),
}

pub struct TarStats {
    pub files: usize,
    pub dirs: usize,
    pub bytes: u64,
    pub created_files: Vec<PathBuf>,
    pub created_dirs: Vec<PathBuf>,
}

fn parse_octal_or_base256(raw: &[u8]) -> io::Result<u64> {
    if raw.is_empty() {
        return Ok(0);
    }
    if raw[0] & 0x80 != 0 {
        // GNU base-256 big-endian encoding
        if raw[0] & 0x40 != 0 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "negative tar base-256 integer",
            ));
        }
        let mut val: u64 = (raw[0] & 0x7f) as u64;
        for &b in &raw[1..] {
            val = val
                .checked_shl(8)
                .and_then(|v| v.checked_add(b as u64))
                .ok_or_else(|| {
                    io::Error::new(io::ErrorKind::InvalidData, "tar integer overflow")
                })?;
        }
        return Ok(val);
    }
    let s = raw
        .iter()
        .copied()
        .take_while(|&b| b != 0)
        .collect::<Vec<u8>>();
    let text = std::str::from_utf8(&s)
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "invalid octal utf8"))?
        .trim();
    if text.is_empty() {
        return Ok(0);
    }
    u64::from_str_radix(text, 8)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, format!("invalid octal '{text}': {e}")))
}

fn cstr_utf8(raw: &[u8]) -> String {
    let end = raw.iter().position(|&b| b == 0).unwrap_or(raw.len());
    String::from_utf8_lossy(&raw[..end]).into_owned()
}

fn verify_checksum(header: &[u8; BLOCK_SIZE]) -> bool {
    let expected = match parse_octal_or_base256(&header[148..156]) {
        Ok(v) => v,
        Err(_) => return false,
    };
    let mut unsigned_sum: u64 = 0;
    let mut signed_sum: i64 = 0;
    for (i, &b) in header.iter().enumerate() {
        let v = if (148..156).contains(&i) { b' ' } else { b };
        unsigned_sum += v as u64;
        signed_sum += (v as i8) as i64;
    }
    expected == unsigned_sum || (expected as i64) == signed_sum
}

fn parse_pax_path(data: &[u8]) -> Option<String> {
    let mut idx = 0;
    let mut path_val = None;
    while idx < data.len() {
        let sp = data[idx..].iter().position(|&b| b == b' ')?;
        let len_str = std::str::from_utf8(&data[idx..idx + sp]).ok()?;
        let rec_len: usize = len_str.parse().ok()?;
        if rec_len == 0 || idx + rec_len > data.len() {
            break;
        }
        let rec = &data[idx + sp + 1..idx + rec_len];
        let rec = rec.strip_suffix(b"\n").unwrap_or(rec);
        if let Some(val) = rec.strip_prefix(b"path=") {
            path_val = Some(String::from_utf8_lossy(val).into_owned());
        }
        idx += rec_len;
    }
    path_val
}

fn is_windows_reserved_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or(name).trim_end_matches([' ', '.']);
    let upper = stem.to_ascii_uppercase();
    matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

/// Validates a tar entry path strictly against Zip Slip, symlinks, drive roots, NTFS ADS,
/// and Windows reserved device names. Returns `Ok(None)` for harmless `.` root markers.
pub fn sanitize_tar_rel_path(raw: &str) -> Result<Option<PathBuf>, String> {
    let normalized = raw.replace('\\', "/");
    if normalized.contains('\0') {
        return Err(format!("Недопустимый NUL-байт в пути архива: {raw}"));
    }
    let trimmed = normalized.trim_start_matches("./");
    if trimmed.is_empty() || trimmed == "." || trimmed == "./" {
        return Ok(None);
    }
    if normalized.starts_with('/') || normalized.starts_with("//") {
        return Err(format!("Абсолютный путь в архиве запрещён: {raw}"));
    }

    let mut clean = PathBuf::new();
    for seg in normalized.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            return Err(format!("Выход за пределы каталога в архиве запрещён: {raw}"));
        }
        if seg.contains(':') {
            return Err(format!("Недопустимый символ ':' (ADS/диск) в пути архива: {raw}"));
        }
        let cleaned_seg = seg;
        if cleaned_seg.ends_with('.') || cleaned_seg.ends_with(' ') {
            return Err(format!("Недопустимое имя файла Windows в архиве: {raw}"));
        }
        if is_windows_reserved_name(cleaned_seg) {
            return Err(format!("Зарезервированное имя Windows в архиве: {raw}"));
        }
        clean.push(cleaned_seg);
    }

    // Extra defense-in-depth using std::path::Component
    for comp in clean.components() {
        match comp {
            Component::Normal(_) => {}
            _ => return Err(format!("Некорректный компонент пути в архиве: {raw}")),
        }
    }

    if clean.as_os_str().is_empty() {
        Ok(None)
    } else {
        Ok(Some(clean))
    }
}

fn read_exact_or_eof(reader: &mut impl Read, buf: &mut [u8; BLOCK_SIZE]) -> io::Result<bool> {
    let mut filled = 0;
    while filled < BLOCK_SIZE {
        let n = reader.read(&mut buf[filled..])?;
        if n == 0 {
            if filled == 0 {
                return Ok(false);
            }
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "truncated tar block",
            ));
        }
        filled += n;
    }
    Ok(true)
}

fn skip_padding(reader: &mut impl Read, size: u64, copy_buf: &mut [u8]) -> io::Result<()> {
    let rem = size % (BLOCK_SIZE as u64);
    if rem == 0 {
        return Ok(());
    }
    let mut to_skip = (BLOCK_SIZE as u64) - rem;
    while to_skip > 0 {
        let chunk = (to_skip as usize).min(copy_buf.len());
        let n = reader.read(&mut copy_buf[..chunk])?;
        if n == 0 {
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "truncated tar padding",
            ));
        }
        to_skip -= n as u64;
    }
    Ok(())
}

fn read_bounded(reader: &mut impl Read, size: u64, limit: u64, copy_buf: &mut [u8]) -> io::Result<Vec<u8>> {
    if size > limit {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("tar metadata entry too large: {size} bytes"),
        ));
    }
    let mut out = vec![0u8; size as usize];
    reader.read_exact(&mut out)?;
    skip_padding(reader, size, copy_buf)?;
    Ok(out)
}

fn ensure_dir_cached(
    dir: &Path,
    install_root: &Path,
    created_cache: &mut HashSet<PathBuf>,
    created_dirs: &mut Vec<PathBuf>,
) -> Result<(), String> {
    if created_cache.contains(dir) {
        return Ok(());
    }
    // Track every newly created intermediate directory so rollback removes them cleanly.
    let mut missing = Vec::new();
    let mut cur = dir;
    while !cur.as_os_str().is_empty() && cur != install_root {
        if created_cache.contains(cur) || cur.exists() {
            break;
        }
        missing.push(cur.to_path_buf());
        match cur.parent() {
            Some(p) => cur = p,
            None => break,
        }
    }
    fs::create_dir_all(dir).map_err(|e| format!("Не удалось создать папку {}: {e}", dir.display()))?;
    for d in missing.into_iter().rev() {
        created_cache.insert(d.clone());
        created_dirs.push(d);
    }
    created_cache.insert(dir.to_path_buf());
    Ok(())
}

pub fn extract_tar_stream<R, F>(
    mut reader: R,
    install_dir: &Path,
    expected_total_bytes: u64,
    cancel: &AtomicBool,
    stats: &mut TarStats,
    mut on_progress: F,
) -> Result<(), String>
where
    R: Read,
    F: FnMut(f64, u64, &str),
{
    let mut header = [0u8; BLOCK_SIZE];
    let mut copy_buf = vec![0u8; 256 * 1024];
    let mut dir_cache: HashSet<PathBuf> = HashSet::new();
    dir_cache.insert(install_dir.to_path_buf());

    let mut pending_pax_path: Option<String> = None;
    let mut pending_gnu_longname: Option<String> = None;
    let mut zero_blocks = 0u8;

    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err("CANCELLED".into());
        }
        let has_block = read_exact_or_eof(&mut reader, &mut header)
            .map_err(|e| format!("Ошибка чтения tar-архива: {e}"))?;
        if !has_block {
            break;
        }
        if header.iter().all(|&b| b == 0) {
            zero_blocks += 1;
            if zero_blocks >= 2 {
                break;
            }
            continue;
        }
        zero_blocks = 0;

        if !verify_checksum(&header) {
            return Err("Контрольная сумма заголовка tar-архива не совпадает.".into());
        }

        let size = parse_octal_or_base256(&header[124..136])
            .map_err(|e| format!("Некорректный размер записи tar: {e}"))?;
        let typeflag = header[156];

        match typeflag {
            b'x' => {
                let data = read_bounded(&mut reader, size, 1024 * 1024, &mut copy_buf)
                    .map_err(|e| format!("Ошибка чтения PAX-заголовка: {e}"))?;
                if let Some(p) = parse_pax_path(&data) {
                    pending_pax_path = Some(p);
                }
                continue;
            }
            b'g' => {
                let _ = read_bounded(&mut reader, size, 1024 * 1024, &mut copy_buf)
                    .map_err(|e| format!("Ошибка чтения global PAX-заголовка: {e}"))?;
                continue;
            }
            b'L' => {
                let data = read_bounded(&mut reader, size, 1024 * 1024, &mut copy_buf)
                    .map_err(|e| format!("Ошибка чтения GNU LongName: {e}"))?;
                let end = data.iter().position(|&b| b == 0).unwrap_or(data.len());
                pending_gnu_longname = Some(String::from_utf8_lossy(&data[..end]).into_owned());
                continue;
            }
            b'K' => {
                let _ = read_bounded(&mut reader, size, 1024 * 1024, &mut copy_buf)
                    .map_err(|e| format!("Ошибка чтения GNU LongLink: {e}"))?;
                continue;
            }
            _ => {}
        }

        let raw_name = if let Some(p) = pending_pax_path.take() {
            pending_gnu_longname = None;
            p
        } else if let Some(p) = pending_gnu_longname.take() {
            p
        } else {
            let name = cstr_utf8(&header[0..100]);
            let prefix = cstr_utf8(&header[345..500]);
            if prefix.is_empty() {
                name
            } else {
                format!("{prefix}/{name}")
            }
        };

        let kind = match typeflag {
            b'0' | 0 => EntryKind::File,
            b'5' => EntryKind::Dir,
            other => EntryKind::Other(other),
        };

        match kind {
            EntryKind::Other(b'1') | EntryKind::Other(b'2') => {
                return Err(format!("Ссылки/симлинки в архиве запрещены: {raw_name}"));
            }
            EntryKind::Other(b'3') | EntryKind::Other(b'4') | EntryKind::Other(b'6') => {
                return Err(format!("Спецфайлы устройств в архиве запрещены: {raw_name}"));
            }
            EntryKind::Other(_) => {
                // Skip unknown non-file metadata safely
                let mut left = size;
                while left > 0 {
                    let chunk = (left as usize).min(copy_buf.len());
                    let n = reader
                        .read(&mut copy_buf[..chunk])
                        .map_err(|e| format!("Ошибка пропуска записи tar: {e}"))?;
                    if n == 0 {
                        return Err("Архив неожиданно оборвался.".into());
                    }
                    left -= n as u64;
                }
                skip_padding(&mut reader, size, &mut copy_buf)
                    .map_err(|e| format!("Ошибка чтения выравнивания tar: {e}"))?;
                continue;
            }
            _ => {}
        }

        let rel_path = match sanitize_tar_rel_path(&raw_name)? {
            Some(p) => p,
            None => {
                let mut left = size;
                while left > 0 {
                    let chunk = (left as usize).min(copy_buf.len());
                    let n = reader
                        .read(&mut copy_buf[..chunk])
                        .map_err(|e| format!("Ошибка чтения tar: {e}"))?;
                    if n == 0 {
                        return Err("Архив неожиданно оборвался.".into());
                    }
                    left -= n as u64;
                }
                skip_padding(&mut reader, size, &mut copy_buf)
                    .map_err(|e| format!("Ошибка чтения выравнивания tar: {e}"))?;
                continue;
            }
        };

        let out_path = install_dir.join(&rel_path);
        match kind {
            EntryKind::Dir => {
                ensure_dir_cached(&out_path, install_dir, &mut dir_cache, &mut stats.created_dirs)?;
                stats.dirs += 1;
                if size > 0 {
                    let mut left = size;
                    while left > 0 {
                        let chunk = (left as usize).min(copy_buf.len());
                        let n = reader
                            .read(&mut copy_buf[..chunk])
                            .map_err(|e| format!("Ошибка чтения tar: {e}"))?;
                        if n == 0 {
                            return Err("Архив неожиданно оборвался.".into());
                        }
                        left -= n as u64;
                    }
                    skip_padding(&mut reader, size, &mut copy_buf)
                        .map_err(|e| format!("Ошибка чтения выравнивания tar: {e}"))?;
                }
            }
            EntryKind::File => {
                if let Some(parent) = out_path.parent() {
                    ensure_dir_cached(parent, install_dir, &mut dir_cache, &mut stats.created_dirs)?;
                }
                let existed = out_path.exists();
                let file = File::create(&out_path)
                    .map_err(|e| format!("Не удалось записать {}: {e}", out_path.display()))?;
                if !existed {
                    stats.created_files.push(out_path.clone());
                }
                let mut writer = BufWriter::with_capacity(256 * 1024, file);
                let mut left = size;
                while left > 0 {
                    if cancel.load(Ordering::Relaxed) {
                        drop(writer);
                        return Err("CANCELLED".into());
                    }
                    let chunk = (left as usize).min(copy_buf.len());
                    let n = reader
                        .read(&mut copy_buf[..chunk])
                        .map_err(|e| format!("Ошибка распаковки {}: {e}", rel_path.display()))?;
                    if n == 0 {
                        return Err(format!(
                            "Архив неожиданно оборвался при записи {}",
                            rel_path.display()
                        ));
                    }
                    writer
                        .write_all(&copy_buf[..n])
                        .map_err(|e| format!("Ошибка записи {}: {e}", out_path.display()))?;
                    left -= n as u64;
                    stats.bytes += n as u64;
                }
                writer
                    .flush()
                    .map_err(|e| format!("Ошибка сброса буфера {}: {e}", out_path.display()))?;
                skip_padding(&mut reader, size, &mut copy_buf)
                    .map_err(|e| format!("Ошибка выравнивания tar: {e}"))?;
                stats.files += 1;

                let ratio = if expected_total_bytes > 0 {
                    (stats.bytes as f64 / expected_total_bytes as f64).min(1.0)
                } else {
                    0.5
                };
                on_progress(ratio, stats.bytes, &rel_path.display().to_string());
            }
            EntryKind::Other(_) => unreachable!(),
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_tar_header(name: &str, size: u64, typeflag: u8) -> [u8; BLOCK_SIZE] {
        let mut h = [0u8; BLOCK_SIZE];
        let nb = name.as_bytes();
        h[..nb.len()].copy_from_slice(nb);
        h[100..108].copy_from_slice(b"0000755\0");
        h[108..116].copy_from_slice(b"0000000\0");
        h[116..124].copy_from_slice(b"0000000\0");
        let sz = format!("{size:011o}\0");
        h[124..136].copy_from_slice(sz.as_bytes());
        h[136..148].copy_from_slice(b"00000000000\0");
        h[148..156].copy_from_slice(b"        ");
        h[156] = typeflag;
        h[257..263].copy_from_slice(b"ustar\0");
        h[263..265].copy_from_slice(b"00");
        let sum: u32 = h.iter().map(|&b| b as u32).sum();
        let ck = format!("{sum:06o}\0 ");
        h[148..156].copy_from_slice(ck.as_bytes());
        h
    }

    fn append_entry(tar: &mut Vec<u8>, name: &str, content: &[u8], typeflag: u8) {
        tar.extend_from_slice(&make_tar_header(name, content.len() as u64, typeflag));
        tar.extend_from_slice(content);
        let rem = content.len() % BLOCK_SIZE;
        if rem != 0 {
            tar.extend(std::iter::repeat(0u8).take(BLOCK_SIZE - rem));
        }
    }

    #[test]
    fn sanitize_blocks_traversal_and_reserved() {
        assert!(sanitize_tar_rel_path("../evil.exe").is_err());
        assert!(sanitize_tar_rel_path("a/../../b").is_err());
        assert!(sanitize_tar_rel_path("/abs/path").is_err());
        assert!(sanitize_tar_rel_path("C:/Windows/System32/a.dll").is_err());
        assert!(sanitize_tar_rel_path("foo.txt:stream").is_err());
        assert!(sanitize_tar_rel_path("dir/CON.txt").is_err());
        assert!(sanitize_tar_rel_path("dir/NUL").is_err());
        assert!(sanitize_tar_rel_path("dir/bad.").is_err());
        assert_eq!(sanitize_tar_rel_path("./").unwrap(), None);
        assert_eq!(
            sanitize_tar_rel_path("./resources/app.asar").unwrap(),
            Some(PathBuf::from("resources").join("app.asar"))
        );
    }

    #[test]
    fn extracts_file_and_pax_long_name() {
        let mut tar = Vec::new();
        let long_path = format!("sub/{}.txt", "a".repeat(120));
        let pax_rec = format!("path={long_path}\n");
        let pax_full = format!("{} {pax_rec}", pax_rec.len() + 4);
        let pax_len = pax_full.len();
        let pax_line = format!("{} {pax_rec}", pax_len);
        let pax_final = if pax_line.len() == pax_len {
            pax_line
        } else {
            format!("{} {pax_rec}", pax_line.len())
        };
        append_entry(&mut tar, "PaxHeader/x", pax_final.as_bytes(), b'x');
        append_entry(&mut tar, "truncated", b"hello craft-sphere", b'0');
        tar.extend(std::iter::repeat(0u8).take(BLOCK_SIZE * 2));

        let tmp = std::env::temp_dir().join(format!("cs_tar_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let cancel = AtomicBool::new(false);
        let mut stats = TarStats {
            files: 0,
            dirs: 0,
            bytes: 0,
            created_files: Vec::new(),
            created_dirs: Vec::new(),
        };
        extract_tar_stream(tar.as_slice(), &tmp, 18, &cancel, &mut stats, |_, _, _| {}).unwrap();
        assert_eq!(stats.files, 1);
        assert_eq!(stats.bytes, 18);
        assert_eq!(
            fs::read_to_string(tmp.join(&long_path)).unwrap(),
            "hello craft-sphere"
        );
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn rejects_symlink() {
        let mut tar = Vec::new();
        append_entry(&mut tar, "link", b"", b'2');
        tar.extend(std::iter::repeat(0u8).take(BLOCK_SIZE * 2));
        let tmp = std::env::temp_dir().join(format!("cs_tar_sym_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let cancel = AtomicBool::new(false);
        let mut stats = TarStats {
            files: 0,
            dirs: 0,
            bytes: 0,
            created_files: Vec::new(),
            created_dirs: Vec::new(),
        };
        assert!(extract_tar_stream(tar.as_slice(), &tmp, 0, &cancel, &mut stats, |_, _, _| {}).is_err());
        let _ = fs::remove_dir_all(&tmp);
    }
}
