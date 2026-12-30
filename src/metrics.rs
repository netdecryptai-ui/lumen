//! Live telemetry sampler. One background thread refreshes all counters every
//! second so HTTP requests only ever read an already-prepared snapshot.

use crate::win::BatteryStatus;
use serde::Serialize;
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use sysinfo::{Disks, Networks, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

#[derive(Clone, Serialize, Default, Debug)]
pub struct CpuMetrics {
    pub usage_percent: f32,
    pub per_core: Vec<f32>,
    pub frequency_mhz: u64,
    pub logical_cores: usize,
}

#[derive(Clone, Serialize, Default, Debug)]
pub struct MemoryMetrics {
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
    pub percent: f32,
    pub commit_total_bytes: u64,
    pub commit_used_bytes: u64,
}

#[derive(Clone, Serialize, Default, Debug)]
pub struct DiskMetrics {
    pub name: String,
    pub mount: String,
    pub file_system: String,
    pub total_bytes: u64,
    pub available_bytes: u64,
    pub used_bytes: u64,
    pub percent: f32,
    pub kind: String,
    pub removable: bool,
    pub read_bps: f64,
    pub write_bps: f64,
}

#[derive(Clone, Serialize, Default, Debug)]
pub struct NetworkMetrics {
    pub rx_bps: f64,
    pub tx_bps: f64,
    pub total_rx_bytes: u64,
    pub total_tx_bytes: u64,
    pub active_interfaces: usize,
}

#[derive(Clone, Serialize, Default, Debug)]
pub struct ProcessMetrics {
    pub pid: u32,
    pub name: String,
    pub cpu: f32,
    pub memory_bytes: u64,
    pub exe: Option<String>,
}

#[derive(Clone, Serialize, Default, Debug)]
pub struct GpuMetrics {
    pub name: String,
    pub usage_percent: f32,
    pub memory_used_bytes: u64,
    pub memory_total_bytes: u64,
    pub temperature_c: f32,
}

#[derive(Clone, Serialize, Default, Debug)]
pub struct Metrics {
    pub ts: u64,
    pub uptime_secs: u64,
    pub cpu: CpuMetrics,
    pub memory: MemoryMetrics,
    pub disks: Vec<DiskMetrics>,
    pub network: NetworkMetrics,
    pub battery: Option<BatteryStatus>,
    pub processes: Vec<ProcessMetrics>,
    pub process_count: usize,
    pub gpu: Option<GpuMetrics>,
}

pub fn spawn_sampler() -> Arc<RwLock<Metrics>> {
    let shared = Arc::new(RwLock::new(Metrics::default()));
    let sink = Arc::clone(&shared);
    std::thread::Builder::new()
        .name("lumen-metrics".into())
        .spawn(move || {
            let Some(mut sampler) = Sampler::new() else {
                return;
            };
            let mut next = Instant::now() + Duration::from_millis(300);
            loop {
                let now = Instant::now();
                if next > now {
                    std::thread::sleep(next - now);
                }
                let snapshot = sampler.sample();
                if let Ok(mut slot) = sink.write() {
                    *slot = snapshot;
                }
                next += Duration::from_secs(1);
                let now = Instant::now();
                if next < now {
                    next = now + Duration::from_secs(1);
                }
            }
        })
        .expect("spawn metrics sampler");
    shared
}

struct Sampler {
    cpu: cpu::CpuMeter,
    sys: System,
    disks: Option<Disks>,
    networks: Option<Networks>,
    last_io: Instant,
    gpu: GpuProbe,
}

impl Sampler {
    fn new() -> Option<Self> {
        let mut cpu = cpu::CpuMeter::new();
        let _ = cpu.sample(); // prime CPU counters

        let mut sys = System::new().ok()?;
        let kind = process_refresh_kind();
        sys.refresh_processes_specifics(ProcessesToUpdate::All, true, kind);

        let disks = Disks::new_with_refreshed_list().ok();
        let networks = Networks::new_with_refreshed_list().ok();

        Some(Self {
            cpu,
            sys,
            disks,
            networks,
            last_io: Instant::now(),
            gpu: GpuProbe::new(),
        })
    }

    fn sample(&mut self) -> Metrics {
        let now = Instant::now();
        let dt = now.duration_since(self.last_io).as_secs_f64().max(0.05);
        self.last_io = now;

        let reading = self.cpu.sample();
        let cpu = CpuMetrics {
            usage_percent: reading.usage,
            per_core: reading.per_core,
            frequency_mhz: reading.frequency_mhz,
            logical_cores: reading.logical_cores,
        };

        let memory = read_memory();

        // Disks: storage usage plus read/write throughput.
        let mut disks_out = Vec::new();
        if let Some(disks) = self.disks.as_mut() {
            disks.refresh(true);
            for d in disks.iter() {
                let total = d.total_space();
                if total == 0 {
                    continue;
                }
                let available = d.available_space().min(total);
                let used = total.saturating_sub(available);
                let usage = d.usage();
                let kind = match format!("{:?}", d.kind()) {
                    k if k.starts_with("Unknown") => "Drive".to_string(),
                    k => k,
                };
                disks_out.push(DiskMetrics {
                    name: d.name().to_string_lossy().into_owned(),
                    mount: d.mount_point().to_string_lossy().into_owned(),
                    file_system: d.file_system().to_string_lossy().into_owned(),
                    total_bytes: total,
                    available_bytes: available,
                    used_bytes: used,
                    percent: round1(used as f64 / total as f64 * 100.0) as f32,
                    kind,
                    removable: d.is_removable(),
                    read_bps: usage.read_bytes as f64 / dt,
                    write_bps: usage.written_bytes as f64 / dt,
                });
            }
        }
        disks_out.sort_by(|a, b| a.mount.cmp(&b.mount));

        // Network: aggregate all non-loopback interfaces.
        let mut network = NetworkMetrics::default();
        if let Some(networks) = self.networks.as_mut() {
            networks.refresh(true);
            let mut rx = 0u64;
            let mut tx = 0u64;
            for (name, data) in networks.iter() {
                let lower = name.to_string_lossy().to_ascii_lowercase();
                if lower.contains("loopback") {
                    continue;
                }
                let iface_rx = data.received();
                let iface_tx = data.transmitted();
                if iface_rx > 0 || iface_tx > 0 {
                    network.active_interfaces += 1;
                }
                rx = rx.saturating_add(iface_rx);
                tx = tx.saturating_add(iface_tx);
                network.total_rx_bytes = network.total_rx_bytes.saturating_add(data.total_received());
                network.total_tx_bytes = network.total_tx_bytes.saturating_add(data.total_transmitted());
            }
            network.rx_bps = rx as f64 / dt;
            network.tx_bps = tx as f64 / dt;
        }

        // Processes. sysinfo reports per-core CPU (up to 100 * cores), so divide
        // by the logical CPU count to show a Task-Manager-style share of the PC.
        self.sys
            .refresh_processes_specifics(ProcessesToUpdate::All, true, process_refresh_kind());
        let cores = cpu.logical_cores.max(1) as f32;
        let mut processes: Vec<ProcessMetrics> = self
            .sys
            .processes()
            .iter()
            .map(|(pid, p)| {
                let cpu_share = (p.cpu_usage() / cores).clamp(0.0, 100.0);
                ProcessMetrics {
                    pid: pid.as_u32(),
                    name: p.name().to_string_lossy().into_owned(),
                    cpu: round1(cpu_share as f64) as f32,
                    memory_bytes: p.memory(),
                    exe: p.exe().map(|e| e.to_string_lossy().into_owned()),
                }
            })
            .collect();
        let process_count = self.sys.processes().len();
        processes.sort_by(|a, b| {
            b.cpu
                .partial_cmp(&a.cpu)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| b.memory_bytes.cmp(&a.memory_bytes))
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        processes.truncate(300);

        Metrics {
            ts: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0),
            uptime_secs: System::uptime().unwrap_or(0),
            cpu,
            memory,
            disks: disks_out,
            network,
            battery: crate::win::battery_status(),
            processes,
            process_count,
            gpu: self.gpu.sample(),
        }
    }
}

fn process_refresh_kind() -> ProcessRefreshKind {
    ProcessRefreshKind::nothing()
        .with_cpu()
        .with_memory()
        .with_exe(UpdateKind::OnlyIfNotSet)
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

/* ------------------------------------------------------------------ */
/* Memory                                                               */
/* ------------------------------------------------------------------ */

#[cfg(windows)]
fn read_memory() -> MemoryMetrics {
    #[repr(C)]
    struct MemoryStatusEx {
        length: u32,
        memory_load: u32,
        total_phys: u64,
        avail_phys: u64,
        total_page_file: u64,
        avail_page_file: u64,
        total_virtual: u64,
        avail_virtual: u64,
        avail_extended_virtual: u64,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalMemoryStatusEx(lp_buffer: *mut MemoryStatusEx) -> i32;
    }
    let mut status = MemoryStatusEx {
        length: std::mem::size_of::<MemoryStatusEx>() as u32,
        memory_load: 0,
        total_phys: 0,
        avail_phys: 0,
        total_page_file: 0,
        avail_page_file: 0,
        total_virtual: 0,
        avail_virtual: 0,
        avail_extended_virtual: 0,
    };
    let ok = unsafe { GlobalMemoryStatusEx(&mut status) };
    if ok == 0 {
        return MemoryMetrics::default();
    }
    let total = status.total_phys;
    let available = status.avail_phys.min(total);
    let used = total.saturating_sub(available);
    MemoryMetrics {
        total_bytes: total,
        used_bytes: used,
        available_bytes: available,
        percent: if total > 0 {
            round1(used as f64 / total as f64 * 100.0) as f32
        } else {
            0.0
        },
        commit_total_bytes: status.total_page_file,
        commit_used_bytes: status.total_page_file.saturating_sub(status.avail_page_file),
    }
}

#[cfg(not(windows))]
fn read_memory() -> MemoryMetrics {
    let mut sys = System::new();
    sys.refresh_memory();
    let total = sys.total_memory();
    let used = sys.used_memory().min(total);
    MemoryMetrics {
        total_bytes: total,
        used_bytes: used,
        available_bytes: total.saturating_sub(used),
        percent: if total > 0 {
            round1(used as f64 / total as f64 * 100.0) as f32
        } else {
            0.0
        },
        commit_total_bytes: sys.total_swap(),
        commit_used_bytes: sys.used_swap(),
    }
}

/* ------------------------------------------------------------------ */
/* NVIDIA GPU probe (optional, best-effort)                             */
/* ------------------------------------------------------------------ */

struct GpuProbe {
    enabled: bool,
    tick: u32,
    last: Option<GpuMetrics>,
}

impl GpuProbe {
    fn new() -> Self {
        let enabled = gpu_command(&["--version"])
            .map(|o| o.status.success())
            .unwrap_or(false);
        Self {
            enabled,
            tick: 0,
            last: None,
        }
    }

    fn sample(&mut self) -> Option<GpuMetrics> {
        if !self.enabled {
            return None;
        }
        self.tick = self.tick.wrapping_add(1);
        if self.tick % 2 == 0 {
            return self.last.clone();
        }
        let output = gpu_command(&[
            "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu",
            "--format=csv,noheader,nounits",
        ]);
        let parsed = output.ok().and_then(|o| {
            if !o.status.success() {
                return None;
            }
            let text = String::from_utf8_lossy(&o.stdout);
            let line = text.lines().next()?.trim();
            let parts: Vec<&str> = line.split(',').map(|s| s.trim()).collect();
            if parts.len() < 5 {
                return None;
            }
            let num = |s: &str| s.parse::<f64>().unwrap_or(0.0).max(0.0);
            Some(GpuMetrics {
                name: parts[0].to_string(),
                usage_percent: num(parts[1]).clamp(0.0, 100.0) as f32,
                memory_used_bytes: (num(parts[2]) * 1024.0 * 1024.0) as u64,
                memory_total_bytes: (num(parts[3]) * 1024.0 * 1024.0) as u64,
                temperature_c: num(parts[4]) as f32,
            })
        });
        if parsed.is_none() {
            self.enabled = false;
        }
        self.last = parsed;
        self.last.clone()
    }
}

fn gpu_command(args: &[&str]) -> std::io::Result<std::process::Output> {
    let mut cmd = std::process::Command::new("nvidia-smi");
    cmd.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd.output()
}

/* ------------------------------------------------------------------ */
/* CPU meter                                                            */
/* ------------------------------------------------------------------ */

#[cfg(windows)]
mod cpu {
    //! CPU usage is read directly from `NtQuerySystemInformation` per logical
    //! processor (no PDH performance counters, no background DLL loading), and
    //! current clock speed comes from `CallNtPowerInformation`.

    use core::ffi::c_void;
    use std::mem::size_of;

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct ProcPerf {
        idle: i64,
        kernel: i64,
        user: i64,
        dpc: i64,
        interrupt: i64,
        interrupt_count: u32,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct ProcessorPower {
        number: u32,
        max_mhz: u32,
        current_mhz: u32,
        mhz_limit: u32,
        max_idle_state: u32,
        current_idle_state: u32,
    }

    const SYSTEM_PROCESSOR_PERFORMANCE_INFORMATION: u32 = 8;
    const STATUS_INFO_LENGTH_MISMATCH: i32 = 0xC000_0004u32 as i32;
    const PROCESSOR_INFORMATION: u32 = 11;

    #[link(name = "ntdll")]
    extern "system" {
        fn NtQuerySystemInformation(
            class: u32,
            info: *mut c_void,
            len: u32,
            ret_len: *mut u32,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetActiveProcessorCount(group: u16) -> u32;
    }

    #[link(name = "powrprof")]
    extern "system" {
        fn CallNtPowerInformation(
            info_class: u32,
            input: *mut c_void,
            input_len: u32,
            output: *mut c_void,
            output_len: u32,
        ) -> i32;
    }

    pub struct CpuReading {
        pub usage: f32,
        pub per_core: Vec<f32>,
        pub frequency_mhz: u64,
        pub logical_cores: usize,
    }

    pub struct CpuMeter {
        prev: Vec<(u64, u64)>,
        current: Vec<(u64, u64)>,
        buf: Vec<ProcPerf>,
        power: Vec<ProcessorPower>,
    }

    impl CpuMeter {
        pub fn new() -> Self {
            let count = unsafe { GetActiveProcessorCount(0xFFFF) } as usize;
            let count = if count == 0 {
                std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1)
            } else {
                count
            };
            Self {
                prev: Vec::with_capacity(count),
                current: Vec::with_capacity(count),
                buf: vec![ProcPerf::default(); count + 1],
                power: Vec::new(),
            }
        }

        fn query(&mut self) -> Option<usize> {
            let entry = size_of::<ProcPerf>();
            let mut needed = self.buf.len().max(1) * entry;
            for _ in 0..3 {
                self.buf.resize(needed / entry, ProcPerf::default());
                let mut returned: u32 = 0;
                let capacity = (self.buf.len() * entry) as u32;
                let status = unsafe {
                    NtQuerySystemInformation(
                        SYSTEM_PROCESSOR_PERFORMANCE_INFORMATION,
                        self.buf.as_mut_ptr().cast(),
                        capacity,
                        &mut returned,
                    )
                };
                if status == 0 {
                    let n = (returned as usize / entry).min(self.buf.len());
                    return (n > 0).then_some(n);
                }
                if status != STATUS_INFO_LENGTH_MISMATCH {
                    return None;
                }
                needed = (returned as usize).max(needed + entry);
            }
            None
        }

        fn frequency_mhz(&mut self, count: usize) -> u64 {
            if count == 0 {
                return 0;
            }
            self.power.clear();
            self.power.resize(count, ProcessorPower::default());
            let bytes = (count * size_of::<ProcessorPower>()) as u32;
            let status = unsafe {
                CallNtPowerInformation(
                    PROCESSOR_INFORMATION,
                    std::ptr::null_mut(),
                    0,
                    self.power.as_mut_ptr().cast(),
                    bytes,
                )
            };
            if status != 0 {
                return 0;
            }
            let sum: u64 = self.power.iter().map(|p| p.current_mhz as u64).sum();
            sum / count as u64
        }

        pub fn sample(&mut self) -> CpuReading {
            let Some(count) = self.query() else {
                return CpuReading {
                    usage: 0.0,
                    per_core: Vec::new(),
                    frequency_mhz: 0,
                    logical_cores: 0,
                };
            };

            self.current.clear();
            let mut busy_total = 0.0f64;
            let mut all_total = 0.0f64;
            let mut per_core = Vec::with_capacity(count);
            for i in 0..count {
                let p = self.buf[i];
                let idle = p.idle.max(0) as u64;
                let total = (p.kernel.max(0) as u64).saturating_add(p.user.max(0) as u64);
                self.current.push((idle, total));
                let mut usage = 0.0f32;
                if let Some(&(prev_idle, prev_total)) = self.prev.get(i) {
                    let dt = total.saturating_sub(prev_total);
                    if dt > 0 {
                        let di = idle.saturating_sub(prev_idle).min(dt);
                        let busy = (dt - di) as f64;
                        usage = (busy / dt as f64 * 100.0).clamp(0.0, 100.0) as f32;
                        busy_total += busy;
                        all_total += dt as f64;
                    }
                }
                per_core.push((usage * 10.0).round() / 10.0);
            }
            std::mem::swap(&mut self.prev, &mut self.current);
            let usage = if all_total > 0.0 {
                (busy_total / all_total * 100.0).clamp(0.0, 100.0) as f32
            } else {
                0.0
            };
            let frequency = self.frequency_mhz(count);
            CpuReading {
                usage: (usage * 10.0).round() / 10.0,
                per_core,
                frequency_mhz: frequency,
                logical_cores: count,
            }
        }
    }
}

#[cfg(not(windows))]
mod cpu {
    use sysinfo::System;

    pub struct CpuReading {
        pub usage: f32,
        pub per_core: Vec<f32>,
        pub frequency_mhz: u64,
        pub logical_cores: usize,
    }

    pub struct CpuMeter {
        sys: System,
    }

    impl CpuMeter {
        pub fn new() -> Self {
            Self { sys: System::new() }
        }

        pub fn sample(&mut self) -> CpuReading {
            self.sys.refresh_cpu_usage();
            let per_core: Vec<f32> = self.sys.cpus().iter().map(|c| c.cpu_usage()).collect();
            let frequency_mhz = self
                .sys
                .cpus()
                .first()
                .map(|c| c.frequency())
                .unwrap_or(0);
            CpuReading {
                usage: self.sys.global_cpu_usage(),
                logical_cores: per_core.len(),
                per_core,
                frequency_mhz,
            }
        }
    }
}
