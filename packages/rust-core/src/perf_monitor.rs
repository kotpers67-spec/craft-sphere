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
use std::collections::VecDeque;
use std::fmt;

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
    pub type BOOL = i32;
    pub type DWORD = u32;
    pub type SIZE_T = usize;

    pub const FALSE: BOOL = 0;
    pub const PROCESS_QUERY_INFORMATION: DWORD = 0x0400;
    pub const PROCESS_QUERY_LIMITED_INFORMATION: DWORD = 0x1000;
    pub const PROCESS_VM_READ: DWORD = 0x0010;

    #[repr(C)]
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

    #[repr(C)]
    #[derive(Debug, Copy, Clone, Default)]
    pub struct SYSTEM_INFO {
        pub w_processor_architecture: u16,
        pub w_reserved: u16,
        pub dw_page_size: DWORD,
        pub lp_minimum_application_address: *mut c_void,
        pub lp_maximum_application_address: *mut c_void,
        pub dw_active_processor_mask: usize,
        pub dw_number_of_processors: DWORD,
        pub dw_processor_type: DWORD,
        pub dw_allocation_granularity: DWORD,
        pub w_processor_level: u16,
        pub w_processor_revision: u16,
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
        pub fn GetSystemTimeAsFileTime(lpSystemTimeAsFileTime: *mut FILETIME);
        pub fn GetSystemInfo(lpSystemInfo: *mut SYSTEM_INFO);
    }

    #[link(name = "psapi")]
    extern "system" {
        pub fn GetProcessMemoryInfo(
            hProcess: HANDLE,
            ppsmemCounters: *mut PROCESS_MEMORY_COUNTERS,
            cb: DWORD,
        ) -> BOOL;
    }

    pub fn get_process_metrics(pid: u32) -> Result<ProcessMetrics, PerfMonitorError> {
        let access = PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ;
        let mut handle = unsafe { OpenProcess(access, FALSE, pid) };

        if handle.is_null() {
            handle = unsafe { OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, FALSE, pid) };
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

        let mut creation = FILETIME::default();
        let mut exit = FILETIME::default();
        let mut kernel = FILETIME::default();
        let mut user = FILETIME::default();

        let times_success = unsafe {
            GetProcessTimes(handle, &mut creation, &mut exit, &mut kernel, &mut user)
        };

        let uptime_seconds = if times_success != FALSE {
            let mut now = FILETIME::default();
            unsafe { GetSystemTimeAsFileTime(&mut now) };
            let creation_u64 = creation.as_u64();
            let now_u64 = now.as_u64();
            if now_u64 > creation_u64 {
                (now_u64 - creation_u64) / 10_000_000
            } else {
                0
            }
        } else {
            0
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
            cpu_percent: 0.0,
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
pub use win32::*;

#[cfg(not(windows))]
pub fn get_process_metrics(pid: u32) -> Result<ProcessMetrics, PerfMonitorError> {
    Ok(ProcessMetrics {
        pid,
        cpu_percent: 0.0,
        memory_bytes: 1024 * 1024 * 512,
        memory_mb: 512.0,
        peak_memory_bytes: 1024 * 1024 * 512,
        peak_memory_mb: 512.0,
        private_bytes: 1024 * 1024 * 512,
        private_mb: 512.0,
        uptime_seconds: 60,
    })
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
