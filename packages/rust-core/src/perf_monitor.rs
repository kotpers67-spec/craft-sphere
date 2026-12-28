//! Модуль мониторинга производительности серверов Minecraft (CraftSphere Perf Monitor)
//!
//! Предоставляет:
//! 1. Опрос системных метрик процессов Minecraft (CPU %, RAM Working Set, Private Bytes, Peak RAM)
//!    через нативный Windows API (psapi / kernel32).
//! 2. Расчет метрик TPS (Ticks Per Second) и MSPT (Milliseconds Per Tick) через скользящее окно тиков.
//! 3. Парсер логов Minecraft для извлечения TPS/MSPT из вывода Paper/Spigot (`/tps`),
//!    Purpur/Paper (`/mspt`), Vanilla 1.20.3+ (`/tick query`) и предупреждений о перегрузке ("Can't keep up!").
//! 4. Расчет индекса здоровья сервера (Tick Health %) и детекция лагов/перегрузок.

use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::fmt;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Стандартный целевой тикрейт Minecraft (тиков в секунду)
pub const TARGET_TPS: f64 = 20.0;
/// Стандартная длительность одного тика в идеальном состоянии (миллисекунд)
pub const TARGET_MSPT: f64 = 50.0;

/// Ошибки модуля мониторинга производительности
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PerfMonitorError {
    /// Процесс с указанным PID не найден или недоступен
    ProcessNotFound(u32),
    /// Ошибка вызова системного API Windows
    SystemApiError(String),
    /// Некорректное значение метрики
    InvalidMetricValue(String),
}

impl fmt::Display for PerfMonitorError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::ProcessNotFound(pid) => write!(f, "Процесс с PID {pid} не найден или завершен"),
            Self::SystemApiError(msg) => write!(f, "Системная ошибка мониторинга: {msg}"),
            Self::InvalidMetricValue(msg) => write!(f, "Некорректное значение метрики: {msg}"),
        }
    }
}

impl std::error::Error for PerfMonitorError {}

/// Системные метрики отдельного процесса Minecraft (Java)
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProcessMetrics {
    pub pid: u32,
    pub cpu_percent: f64,
    pub memory_bytes: u64,
    pub memory_mb: f64,
    pub peak_memory_bytes: u64,
    pub peak_memory_mb: f64,
    pub private_bytes: u64,
    pub private_mb: f64,
    pub uptime_seconds: u64,
}

/// Выборка TPS из логов сервера за 1, 5 и 15 минут (формат Paper/Spigot)
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TpsLogSample {
    pub tps_1m: f64,
    pub tps_5m: f64,
    pub tps_15m: f64,
}

/// Выборка MSPT из логов сервера (формат Paper/Purpur `/mspt`)
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MsptLogSample {
    pub avg_mspt: f64,
    pub min_mspt: f64,
    pub max_mspt: f64,
    pub effective_tps: f64,
}

/// Информация о перегрузке сервера ("Can't keep up!")
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OverloadWarning {
    pub behind_ms: u64,
    pub behind_ticks: u64,
    pub estimated_mspt: f64,
    pub estimated_tps: f64,
}

/// Сводный отчет о производительности сервера
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PerformanceReport {
    pub process: Option<ProcessMetrics>,
    pub tps: f64,
    pub mspt: f64,
    pub tick_health_percent: f64,
    pub is_overloaded: bool,
}

// ============================================================================
// Расчет TPS и MSPT
// ============================================================================

pub fn calculate_tps_from_mspt(mspt: f64) -> f64 {
    if !mspt.is_finite() || mspt <= 0.0 {
        return TARGET_TPS;
    }
    if mspt <= TARGET_MSPT {
        TARGET_TPS
    } else {
        let tps = 1000.0 / mspt;
        if tps > TARGET_TPS {
            TARGET_TPS
        } else if tps < 0.0 {
            0.0
        } else {
            (tps * 100.0).round() / 100.0
        }
    }
}

pub fn calculate_tick_health(tps: f64) -> f64 {
    if !tps.is_finite() || tps <= 0.0 {
        return 0.0;
    }
    let health = (tps / TARGET_TPS) * 100.0;
    health.clamp(0.0, 100.0)
}

#[derive(Debug, Clone)]
pub struct TickWindowTracker {
    capacity: usize,
    samples: VecDeque<f64>,
}

impl TickWindowTracker {
    pub fn new(capacity: usize) -> Self {
        Self {
            capacity: capacity.max(10),
            samples: VecDeque::with_capacity(capacity),
        }
    }

    pub fn record_tick(&mut self, mspt: f64) {
        if !mspt.is_finite() || mspt < 0.0 {
            return;
        }
        if self.samples.len() >= self.capacity {
            self.samples.pop_front();
        }
        self.samples.push_back(mspt);
    }

    pub fn count(&self) -> usize {
        self.samples.len()
    }

    pub fn average_mspt(&self) -> f64 {
        if self.samples.is_empty() {
            return TARGET_MSPT;
        }
        let sum: f64 = self.samples.iter().sum();
        sum / self.samples.len() as f64
    }

    pub fn min_mspt(&self) -> f64 {
        self.samples
            .iter()
            .copied()
            .fold(f64::INFINITY, |a, b| a.min(b))
    }

    pub fn max_mspt(&self) -> f64 {
        self.samples
            .iter()
            .copied()
            .fold(0.0, |a, b| a.max(b))
    }

    pub fn current_tps(&self) -> f64 {
        calculate_tps_from_mspt(self.average_mspt())
    }

    pub fn tick_health_percent(&self) -> f64 {
        calculate_tick_health(self.current_tps())
    }
}

impl Default for TickWindowTracker {
    fn default() -> Self {
        Self::new(100)
    }
}

// ============================================================================
// Парсер логов Minecraft (TPS / MSPT / Overload)
// ============================================================================

static RE_COLOR_CODES: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)§[0-9a-fk-or]|&[0-9a-fk-or]|\x1b\[[0-9;]*[a-zA-Z]").unwrap()
});

static RE_PAPER_TPS: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)TPS\s+from\s+last\s+1m,\s*5m,\s*15m:\s*([0-9.]+),\s*([0-9.]+),\s*([0-9.]+)").unwrap()
});

static RE_GENERIC_TPS: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:current\s+tps\s*=\s*|tps:\s*)([0-9.]+)").unwrap()
});

static RE_PAPER_MSPT: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:5s|tick\s*times|avg\/min\/max)?[^0-9]*([0-9.]+)\s*/\s*([0-9.]+)\s*/\s*([0-9.]+)\s*ms").unwrap()
});

static RE_VANILLA_TICK_QUERY: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)average\s+tick\s+time:\s*([0-9.]+)\s*ms").unwrap()
});

static RE_OVERLOAD_WARNING: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)running\s+([0-9]+)\s*ms\s+or\s+([0-9]+)\s*ticks?\s+behind").unwrap()
});

pub fn strip_minecraft_formatting(input: &str) -> String {
    RE_COLOR_CODES.replace_all(input, "").to_string()
}

pub fn parse_tps_from_log_line(line: &str) -> Option<TpsLogSample> {
    let clean = strip_minecraft_formatting(line);

    if let Some(caps) = RE_PAPER_TPS.captures(&clean) {
        let tps_1m = caps.get(1)?.as_str().parse::<f64>().ok()?;
        let tps_5m = caps.get(2)?.as_str().parse::<f64>().ok()?;
        let tps_15m = caps.get(3)?.as_str().parse::<f64>().ok()?;

        return Some(TpsLogSample {
            tps_1m: tps_1m.min(TARGET_TPS),
            tps_5m: tps_5m.min(TARGET_TPS),
            tps_15m: tps_15m.min(TARGET_TPS),
        });
    }

    if let Some(caps) = RE_GENERIC_TPS.captures(&clean) {
        let tps = caps.get(1)?.as_str().parse::<f64>().ok()?;
        let clamped = tps.min(TARGET_TPS);
        return Some(TpsLogSample {
            tps_1m: clamped,
            tps_5m: clamped,
            tps_15m: clamped,
        });
    }

    None
}

pub fn parse_mspt_from_log_line(line: &str) -> Option<MsptLogSample> {
    let clean = strip_minecraft_formatting(line);

    if let Some(caps) = RE_PAPER_MSPT.captures(&clean) {
        let avg = caps.get(1)?.as_str().parse::<f64>().ok()?;
        let min = caps.get(2)?.as_str().parse::<f64>().ok()?;
        let max = caps.get(3)?.as_str().parse::<f64>().ok()?;

        return Some(MsptLogSample {
            avg_mspt: avg,
            min_mspt: min,
            max_mspt: max,
            effective_tps: calculate_tps_from_mspt(avg),
        });
    }

    if let Some(caps) = RE_VANILLA_TICK_QUERY.captures(&clean) {
        let avg = caps.get(1)?.as_str().parse::<f64>().ok()?;
        return Some(MsptLogSample {
            avg_mspt: avg,
            min_mspt: avg,
            max_mspt: avg,
            effective_tps: calculate_tps_from_mspt(avg),
        });
    }

    None
}

pub fn parse_overload_from_log_line(line: &str) -> Option<OverloadWarning> {
    let clean = strip_minecraft_formatting(line);

    if let Some(caps) = RE_OVERLOAD_WARNING.captures(&clean) {
        let behind_ms = caps.get(1)?.as_str().parse::<u64>().ok()?;
        let behind_ticks = caps.get(2)?.as_str().parse::<u64>().ok()?;

        let effective_ticks = behind_ticks.max(1) as f64;
        let lag_per_tick = (behind_ms as f64) / effective_ticks;
        let estimated_mspt = TARGET_MSPT + lag_per_tick;
        let estimated_tps = calculate_tps_from_mspt(estimated_mspt);

        return Some(OverloadWarning {
            behind_ms,
            behind_ticks,
            estimated_mspt: (estimated_mspt * 100.0).round() / 100.0,
            estimated_tps,
        });
    }

    None
}

// ============================================================================
// Опрос метрик процессов через Windows API
// ============================================================================

#[cfg(windows)]
mod win32 {
    use super::*;
    use std::ffi::c_void;

    pub type HANDLE = *mut c_void;
    #[allow(clippy::upper_case_acronyms)]
    pub type BOOL = i32;
    #[allow(clippy::upper_case_acronyms)]
    pub type DWORD = u32;
    #[allow(non_camel_case_types)]
    pub type SIZE_T = usize;

    pub const FALSE: BOOL = 0;
    pub const PROCESS_QUERY_INFORMATION: DWORD = 0x0400;
    pub const PROCESS_QUERY_LIMITED_INFORMATION: DWORD = 0x1000;

    #[repr(C)]
    #[allow(non_snake_case)]
    #[derive(Debug, Copy, Clone, Default)]
    pub struct FILETIME {
        pub dwLowDateTime: DWORD,
        pub dwHighDateTime: DWORD,
    }

    impl FILETIME {
        pub fn as_u64(&self) -> u64 {
            ((self.dwHighDateTime as u64) << 32) | (self.dwLowDateTime as u64)
        }
    }

    #[repr(C)]
    #[derive(Debug, Copy, Clone)]
    pub struct PROCESS_MEMORY_COUNTERS {
        pub cb: DWORD,
        pub page_fault_count: DWORD,
        pub peak_working_set_size: SIZE_T,
        pub working_set_size: SIZE_T,
        pub quota_peak_paged_pool_usage: SIZE_T,
        pub quota_paged_pool_usage: SIZE_T,
        pub quota_peak_non_paged_pool_usage: SIZE_T,
        pub quota_non_paged_pool_usage: SIZE_T,
        pub pagefile_usage: SIZE_T,
        pub peak_pagefile_usage: SIZE_T,
    }

    impl Default for PROCESS_MEMORY_COUNTERS {
        fn default() -> Self {
            Self {
                cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as DWORD,
                page_fault_count: 0,
                peak_working_set_size: 0,
                working_set_size: 0,
                quota_peak_paged_pool_usage: 0,
                quota_paged_pool_usage: 0,
                quota_peak_non_paged_pool_usage: 0,
                quota_non_paged_pool_usage: 0,
                pagefile_usage: 0,
                peak_pagefile_usage: 0,
            }
        }
    }

    #[link(name = "kernel32")]
    extern "system" {
        pub fn OpenProcess(dwDesiredAccess: DWORD, bInheritHandle: BOOL, dwProcessId: DWORD) -> HANDLE;
        pub fn CloseHandle(hObject: HANDLE) -> BOOL;
        pub fn GetProcessTimes(
            hProcess: HANDLE,
            lpCreationTime: *mut FILETIME,
            lpExitTime: *mut FILETIME,
            lpKernelTime: *mut FILETIME,
            lpUserTime: *mut FILETIME,
        ) -> BOOL;
        pub fn GetSystemTimes(
            lpIdleTime: *mut FILETIME,
            lpKernelTime: *mut FILETIME,
            lpUserTime: *mut FILETIME,
        ) -> BOOL;
        pub fn GetSystemTimeAsFileTime(lpSystemTimeAsFileTime: *mut FILETIME);
    }

    #[link(name = "psapi")]
    extern "system" {
        pub fn GetProcessMemoryInfo(
            hProcess: HANDLE,
            ppsmemCounters: *mut PROCESS_MEMORY_COUNTERS,
            cb: DWORD,
        ) -> BOOL;
    }

    #[derive(Debug, Clone, Copy)]
    struct CpuSample {
        proc_ticks: u64,
        sys_ticks: u64,
        sampled_at: Instant,
        last_percent: f64,
    }

    static CPU_SAMPLES: Lazy<Mutex<HashMap<u32, CpuSample>>> =
        Lazy::new(|| Mutex::new(HashMap::new()));

    fn read_times(handle: HANDLE) -> Option<(u64, u64, u64)> {
        let mut creation = FILETIME::default();
        let mut exit = FILETIME::default();
        let mut kernel = FILETIME::default();
        let mut user = FILETIME::default();

        let times_ok = unsafe {
            GetProcessTimes(handle, &mut creation, &mut exit, &mut kernel, &mut user)
        };
        if times_ok == FALSE {
            return None;
        }

        let mut sys_idle = FILETIME::default();
        let mut sys_kernel = FILETIME::default();
        let mut sys_user = FILETIME::default();

        let sys_ok = unsafe {
            GetSystemTimes(&mut sys_idle, &mut sys_kernel, &mut sys_user)
        };
        if sys_ok == FALSE {
            return None;
        }

        let proc_ticks = kernel.as_u64().saturating_add(user.as_u64());
        // В Win32 GetSystemTimes kernel уже включает idle, поэтому total = kernel + user
        let sys_ticks = sys_kernel.as_u64().saturating_add(sys_user.as_u64());
        Some((creation.as_u64(), proc_ticks, sys_ticks))
    }

    fn compute_cpu_percent(pid: u32, handle: HANDLE, proc_ticks: u64, sys_ticks: u64) -> f64 {
        let now = Instant::now();
        let prev = {
            if let Ok(mut guard) = CPU_SAMPLES.lock() {
                if guard.len() > 256 {
                    guard.retain(|_, s| now.duration_since(s.sampled_at) < Duration::from_secs(120));
                }
                guard.get(&pid).copied()
            } else {
                None
            }
        };

        let (prev_proc, prev_sys, fallback_percent, curr_proc, curr_sys) = match prev {
            Some(s) if sys_ticks > s.sys_ticks && now.duration_since(s.sampled_at) < Duration::from_secs(60) => {
                (s.proc_ticks, s.sys_ticks, s.last_percent, proc_ticks, sys_ticks)
            }
            _ => {
                // Первый замер для данного PID: делаем короткое окно 80 мс,
                // чтобы сразу вернуть реальную дельту CPU% вместо 0.0.
                std::thread::sleep(Duration::from_millis(80));
                if let Some((_, p2, s2)) = read_times(handle) {
                    (proc_ticks, sys_ticks, 0.0, p2, s2)
                } else {
                    return 0.0;
                }
            }
        };

        let delta_proc = curr_proc.saturating_sub(prev_proc);
        let delta_sys = curr_sys.saturating_sub(prev_sys);

        let percent = if delta_sys > 0 {
            let raw = (delta_proc as f64 / delta_sys as f64) * 100.0;
            ((raw.clamp(0.0, 100.0)) * 100.0).round() / 100.0
        } else {
            fallback_percent
        };

        if let Ok(mut guard) = CPU_SAMPLES.lock() {
            guard.insert(
                pid,
                CpuSample {
                    proc_ticks: curr_proc,
                    sys_ticks: curr_sys,
                    sampled_at: Instant::now(),
                    last_percent: percent,
                },
            );
        }

        percent
    }

    pub fn get_process_metrics(pid: u32) -> Result<ProcessMetrics, PerfMonitorError> {
        let mut handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid) };

        if handle.is_null() {
            handle = unsafe { OpenProcess(PROCESS_QUERY_INFORMATION, FALSE, pid) };
        }

        if handle.is_null() {
            return Err(PerfMonitorError::ProcessNotFound(pid));
        }

        struct HandleGuard(HANDLE);
        impl Drop for HandleGuard {
            fn drop(&mut self) {
                if !self.0.is_null() {
                    unsafe { CloseHandle(self.0) };
                }
            }
        }
        let _guard = HandleGuard(handle);

        let mut pmc = PROCESS_MEMORY_COUNTERS::default();
        let mem_success = unsafe {
            GetProcessMemoryInfo(
                handle,
                &mut pmc,
                std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as DWORD,
            )
        };

        if mem_success == FALSE {
            return Err(PerfMonitorError::SystemApiError(
                "Не удалось получить ProcessMemoryInfo".to_string(),
            ));
        }

        let (uptime_seconds, cpu_percent) = if let Some((creation_u64, proc_ticks, sys_ticks)) = read_times(handle) {
            let mut now_ft = FILETIME::default();
            unsafe { GetSystemTimeAsFileTime(&mut now_ft) };
            let now_u64 = now_ft.as_u64();
            let uptime = if now_u64 > creation_u64 {
                (now_u64 - creation_u64) / 10_000_000
            } else {
                0
            };
            let cpu = compute_cpu_percent(pid, handle, proc_ticks, sys_ticks);
            (uptime, cpu)
        } else {
            (0, 0.0)
        };

        let working_set = pmc.working_set_size as u64;
        let peak_working_set = pmc.peak_working_set_size as u64;
        let private_bytes = pmc.pagefile_usage as u64;

        let to_mb = |bytes: u64| -> f64 {
            let mb = (bytes as f64) / (1024.0 * 1024.0);
            (mb * 100.0).round() / 100.0
        };

        Ok(ProcessMetrics {
            pid,
            cpu_percent,
            memory_bytes: working_set,
            memory_mb: to_mb(working_set),
            peak_memory_bytes: peak_working_set,
            peak_memory_mb: to_mb(peak_working_set),
            private_bytes,
            private_mb: to_mb(private_bytes),
            uptime_seconds,
        })
    }
}

#[cfg(windows)]
pub use win32::get_process_metrics;

#[cfg(target_os = "linux")]
pub fn get_process_metrics(pid: u32) -> Result<ProcessMetrics, PerfMonitorError> {
    use std::fs;

    #[derive(Debug, Clone, Copy)]
    struct ProcSample {
        proc_ticks: u64,
        sys_ticks: u64,
        sampled_at: Instant,
        last_percent: f64,
    }

    static LINUX_CPU_SAMPLES: Lazy<Mutex<HashMap<u32, ProcSample>>> =
        Lazy::new(|| Mutex::new(HashMap::new()));

    fn read_proc_ticks(pid: u32) -> Result<(u64, u64, u64), PerfMonitorError> {
        let stat_path = format!("/proc/{pid}/stat");
        let stat_content = fs::read_to_string(&stat_path)
            .map_err(|_| PerfMonitorError::ProcessNotFound(pid))?;
        // Поле comm может содержать пробелы в скобках, ищем последнюю ')'
        let rparen = stat_content
            .rfind(')')
            .ok_or_else(|| PerfMonitorError::SystemApiError("Некорректный формат /proc/<pid>/stat".to_string()))?;
        let fields: Vec<&str> = stat_content[rparen + 1..].split_whitespace().collect();
        if fields.len() < 20 {
            return Err(PerfMonitorError::SystemApiError("Недостаточно полей в /proc/<pid>/stat".to_string()));
        }
        // После ')': state(0), ppid(1), ..., utime(11), stime(12), ..., starttime(19)
        let utime = fields[11].parse::<u64>().unwrap_or(0);
        let stime = fields[12].parse::<u64>().unwrap_or(0);
        let start_ticks = fields[19].parse::<u64>().unwrap_or(0);

        let sys_stat = fs::read_to_string("/proc/stat")
            .map_err(|e| PerfMonitorError::SystemApiError(format!("Ошибка чтения /proc/stat: {e}")))?;
        let sys_ticks: u64 = sys_stat
            .lines()
            .next()
            .unwrap_or("")
            .split_whitespace()
            .skip(1)
            .filter_map(|v| v.parse::<u64>().ok())
            .sum();

        Ok((utime.saturating_add(stime), sys_ticks, start_ticks))
    }

    let (proc_ticks, sys_ticks, start_ticks) = read_proc_ticks(pid)?;

    let status_content = fs::read_to_string(format!("/proc/{pid}/status"))
        .map_err(|_| PerfMonitorError::ProcessNotFound(pid))?;

    let mut rss_kb: u64 = 0;
    let mut hwm_kb: u64 = 0;
    let mut data_kb: u64 = 0;
    for line in status_content.lines() {
        let mut parts = line.split_whitespace();
        let Some(key) = parts.next() else { continue };
        let Some(val) = parts.next().and_then(|v| v.parse::<u64>().ok()) else { continue };
        match key {
            "VmRSS:" => rss_kb = val,
            "VmHWM:" => hwm_kb = val,
            "VmData:" => data_kb = val,
            _ => {}
        }
    }

    let memory_bytes = rss_kb.saturating_mul(1024);
    let peak_memory_bytes = hwm_kb.max(rss_kb).saturating_mul(1024);
    let private_bytes = data_kb.saturating_mul(1024);

    let sys_uptime_secs = fs::read_to_string("/proc/uptime")
        .ok()
        .and_then(|s| s.split_whitespace().next().and_then(|v| v.parse::<f64>().ok()))
        .unwrap_or(0.0);
    // Стандартный USER_HZ в Linux — 100 тиков/сек
    let clk_tck = 100.0;
    let uptime_seconds = (sys_uptime_secs - (start_ticks as f64 / clk_tck)).max(0.0) as u64;

    let now = Instant::now();
    let prev = LINUX_CPU_SAMPLES
        .lock()
        .ok()
        .and_then(|m| m.get(&pid).copied());

    let (p0, s0, p1, s1, fallback) = match prev {
        Some(s) if sys_ticks > s.sys_ticks && now.duration_since(s.sampled_at) < Duration::from_secs(60) => {
            (s.proc_ticks, s.sys_ticks, proc_ticks, sys_ticks, s.last_percent)
        }
        _ => {
            std::thread::sleep(Duration::from_millis(80));
            match read_proc_ticks(pid) {
                Ok((p2, s2, _)) => (proc_ticks, sys_ticks, p2, s2, 0.0),
                Err(_) => (proc_ticks, sys_ticks, proc_ticks, sys_ticks, 0.0),
            }
        }
    };

    let delta_proc = p1.saturating_sub(p0);
    let delta_sys = s1.saturating_sub(s0);
    let cpu_percent = if delta_sys > 0 {
        let raw = (delta_proc as f64 / delta_sys as f64) * 100.0;
        ((raw.clamp(0.0, 100.0)) * 100.0).round() / 100.0
    } else {
        fallback
    };

    if let Ok(mut guard) = LINUX_CPU_SAMPLES.lock() {
        guard.insert(
            pid,
            ProcSample {
                proc_ticks: p1,
                sys_ticks: s1,
                sampled_at: Instant::now(),
                last_percent: cpu_percent,
            },
        );
    }

    let to_mb = |bytes: u64| -> f64 {
        let mb = (bytes as f64) / (1024.0 * 1024.0);
        (mb * 100.0).round() / 100.0
    };

    Ok(ProcessMetrics {
        pid,
        cpu_percent,
        memory_bytes,
        memory_mb: to_mb(memory_bytes),
        peak_memory_bytes,
        peak_memory_mb: to_mb(peak_memory_bytes),
        private_bytes,
        private_mb: to_mb(private_bytes),
        uptime_seconds,
    })
}

#[cfg(all(not(windows), not(target_os = "linux")))]
pub fn get_process_metrics(_pid: u32) -> Result<ProcessMetrics, PerfMonitorError> {
    Err(PerfMonitorError::SystemApiError(
        "Опрос метрик процесса не поддерживается на данной ОС".to_string(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_calculate_tps_from_mspt() {
        assert_eq!(calculate_tps_from_mspt(10.0), 20.0);
        assert_eq!(calculate_tps_from_mspt(50.0), 20.0);
        assert_eq!(calculate_tps_from_mspt(100.0), 10.0);
        assert_eq!(calculate_tps_from_mspt(200.0), 5.0);
    }

    #[test]
    fn test_calculate_tick_health() {
        assert_eq!(calculate_tick_health(20.0), 100.0);
        assert_eq!(calculate_tick_health(10.0), 50.0);
    }

    #[test]
    fn test_tick_window_tracker() {
        let mut tracker = TickWindowTracker::new(5);
        for _ in 0..5 {
            tracker.record_tick(40.0);
        }
        assert_eq!(tracker.count(), 5);
        assert_eq!(tracker.average_mspt(), 40.0);
        assert_eq!(tracker.current_tps(), 20.0);
    }

    #[test]
    fn test_strip_formatting() {
        let formatted = "§aTPS from last 1m: §620.0§r \x1b[31mRed\x1b[0m";
        let clean = strip_minecraft_formatting(formatted);
        assert_eq!(clean, "TPS from last 1m: 20.0 Red");
    }

    #[test]
    fn test_parse_paper_tps_log() {
        let line = "TPS from last 1m, 5m, 15m: 20.0, 19.85, 18.50";
        let parsed = parse_tps_from_log_line(line).expect("Должно распарситься");
        assert_eq!(parsed.tps_1m, 20.0);
        assert_eq!(parsed.tps_5m, 19.85);
        assert_eq!(parsed.tps_15m, 18.50);
    }

    #[test]
    fn test_parse_paper_mspt_log() {
        let line = "Server tick times (avg/min/max) from last 5s, 10s, 60s: 14.2/9.1/28.4 ms";
        let parsed = parse_mspt_from_log_line(line).expect("MSPT должен распарситься");
        assert_eq!(parsed.avg_mspt, 14.2);
        assert_eq!(parsed.min_mspt, 9.1);
        assert_eq!(parsed.max_mspt, 28.4);
    }
}
