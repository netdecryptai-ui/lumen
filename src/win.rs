//! Thin, dependency-free bindings to the handful of Windows APIs Lumen needs:
//! Recycle Bin moves, process termination, battery state, browser launch and
//! a safe PowerShell runner for read-only hardware inventory.

use serde::Serialize;
use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Clone, Serialize, Default, Debug)]
pub struct BatteryStatus {
    pub percent: u8,
    pub charging: bool,
    pub plugged_in: bool,
    pub has_battery: bool,
}

/* ------------------------------------------------------------------ */
/* PowerShell runner                                                    */
/* ------------------------------------------------------------------ */

fn base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((bytes.len() + 2) / 3 * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = *chunk.get(1).unwrap_or(&0) as u32;
        let b2 = *chunk.get(2).unwrap_or(&0) as u32;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

/// Runs a PowerShell script via `-EncodedCommand` (UTF-16LE) so that arbitrary
/// script contents never have to survive command-line quoting. Returns stdout.
pub fn run_powershell(script: &str, sta: bool) -> Result<String, String> {
    let mut utf16 = Vec::with_capacity(script.len() * 2 + 2);
    for unit in script.encode_utf16() {
        utf16.extend_from_slice(&unit.to_le_bytes());
    }
    let encoded = base64(&utf16);

    let mut cmd = Command::new("powershell.exe");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
    ]);
    if sta {
        cmd.arg("-STA");
    }
    cmd.arg("-EncodedCommand").arg(encoded);

    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let output = cmd.output().map_err(|e| format!("Could not start PowerShell: {e}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout).trim_start_matches('\u{feff}').trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if output.status.success() {
        Ok(stdout)
    } else if !stdout.is_empty() {
        Ok(stdout)
    } else {
        Err(if stderr.is_empty() {
            format!("PowerShell exited with {}", output.status)
        } else {
            stderr
        })
    }
}

/// Initializes COM on the calling thread (needed by some shell operations).
pub fn com_init() {
    #[cfg(windows)]
    {
        #[link(name = "ole32")]
        extern "system" {
            fn CoInitializeEx(reserved: *mut core::ffi::c_void, co_init: u32) -> i32;
        }
        // COINIT_APARTMENTTHREADED; S_OK, S_FALSE and RPC_E_CHANGED_MODE are all fine.
        unsafe {
            CoInitializeEx(std::ptr::null_mut(), 0x2);
        }
    }
}

/// Opens a localhost URL in the user's default browser.
pub fn open_browser(url: &str) {
    #[cfg(windows)]
    {
        let _ = Command::new("cmd")
            .args(["/C", "start", "", url])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("open").arg(url).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = Command::new("xdg-open").arg(url).spawn();
    }
}

/* ------------------------------------------------------------------ */
/* Session token                                                        */
/* ------------------------------------------------------------------ */

pub fn random_token() -> String {
    let mut bytes = [0u8; 24];
    let ok = {
        #[cfg(windows)]
        {
            #[link(name = "bcrypt")]
            extern "system" {
                fn BCryptGenRandom(
                    h_algorithm: *mut core::ffi::c_void,
                    pb_buffer: *mut u8,
                    cb_buffer: u32,
                    dw_flags: u32,
                ) -> i32;
            }
            // BCRYPT_USE_SYSTEM_PREFERRED_RNG
            unsafe { BCryptGenRandom(std::ptr::null_mut(), bytes.as_mut_ptr(), bytes.len() as u32, 2) == 0 }
        }
        #[cfg(not(windows))]
        {
            false
        }
    };
    if !ok {
        // Extremely unlikely fallback: mix OS entropy sources through SipHash.
        use std::collections::hash_map::RandomState;
        use std::hash::{BuildHasher, Hasher};
        use std::time::{SystemTime, UNIX_EPOCH};
        let mut seed = RandomState::new().build_hasher();
        seed.write_u128(
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0),
        );
        seed.write_u32(std::process::id());
        let a = seed.finish();
        let mut seed2 = RandomState::new().build_hasher();
        seed2.write_u64(a);
        seed2.write_usize(&bytes as *const _ as usize);
        let b = seed2.finish();
        bytes[..8].copy_from_slice(&a.to_le_bytes());
        bytes[8..16].copy_from_slice(&b.to_le_bytes());
        seed.write_u64(b);
        bytes[16..24].copy_from_slice(&seed.finish().to_le_bytes());
    }
    let mut out = String::with_capacity(48);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(out, "{b:02x}");
    }
    out
}

/* ------------------------------------------------------------------ */
/* Windows implementations                                              */
/* ------------------------------------------------------------------ */

#[cfg(windows)]
mod imp {
    use super::BatteryStatus;
    use core::ffi::c_void;

    #[repr(C)]
    struct ShFileOpStructW {
        hwnd: *mut c_void,
        w_func: u32,
        p_from: *const u16,
        p_to: *const u16,
        f_flags: u16,
        f_any_operations_aborted: i32,
        h_name_mappings: *mut c_void,
        lpsz_progress_title: *const u16,
    }

    #[repr(C)]
    struct SystemPowerStatus {
        ac_line_status: u8,
        battery_flag: u8,
        battery_life_percent: u8,
        system_status_flag: u8,
        battery_life_time: u32,
        battery_full_life_time: u32,
    }

    #[link(name = "shell32")]
    extern "system" {
        fn SHFileOperationW(lp_file_op: *mut ShFileOpStructW) -> i32;
        fn SHEmptyRecycleBinW(hwnd: *mut c_void, psz_root_path: *const u16, dw_flags: u32) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetSystemPowerStatus(lp_system_power_status: *mut SystemPowerStatus) -> i32;
        fn OpenProcess(dw_desired_access: u32, b_inherit_handle: i32, dw_process_id: u32) -> *mut c_void;
        fn TerminateProcess(h_process: *mut c_void, u_exit_code: u32) -> i32;
        fn CloseHandle(h_object: *mut c_void) -> i32;
        fn GetLastError() -> u32;
    }

    /// Moves files/folders to the Recycle Bin using the native shell operation
    /// (`FOF_ALLOWUNDO`). Returns Ok(()) when the shell reports success; callers
    /// still verify each path afterwards, because a batch can partially succeed.
    pub fn recycle_paths(paths: &[String]) -> Result<(), String> {
        if paths.is_empty() {
            return Ok(());
        }
        let mut from: Vec<u16> = Vec::new();
        for p in paths {
            from.extend(p.encode_utf16());
            from.push(0);
        }
        from.push(0); // double-null terminated list

        let mut op = ShFileOpStructW {
            hwnd: std::ptr::null_mut(),
            w_func: 3, // FO_DELETE
            p_from: from.as_ptr(),
            p_to: std::ptr::null(),
            // FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI
            f_flags: 0x0040 | 0x0010 | 0x0004 | 0x0400,
            f_any_operations_aborted: 0,
            h_name_mappings: std::ptr::null_mut(),
            lpsz_progress_title: std::ptr::null(),
        };
        let code = unsafe { SHFileOperationW(&mut op) };
        if code == 0 {
            Ok(())
        } else {
            Err(format!("The Recycle Bin operation failed (shell code 0x{code:X})."))
        }
    }

    pub fn empty_recycle_bin() -> Result<(), String> {
        // SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND
        let hr = unsafe { SHEmptyRecycleBinW(std::ptr::null_mut(), std::ptr::null(), 1 | 2 | 4) };
        if hr >= 0 {
            Ok(())
        } else {
            Err(format!("Windows could not empty the Recycle Bin (0x{:08X}).", hr as u32))
        }
    }

    pub fn battery_status() -> Option<BatteryStatus> {
        let mut s = SystemPowerStatus {
            ac_line_status: 255,
            battery_flag: 255,
            battery_life_percent: 255,
            system_status_flag: 0,
            battery_life_time: u32::MAX,
            battery_full_life_time: u32::MAX,
        };
        let ok = unsafe { GetSystemPowerStatus(&mut s) };
        if ok == 0 {
            return None;
        }
        // 128 = no system battery, 255 = unknown
        let has_battery = s.battery_flag != 128 && s.battery_life_percent != 255;
        if !has_battery {
            return None;
        }
        Some(BatteryStatus {
            percent: s.battery_life_percent.min(100),
            charging: (s.battery_flag & 0x08) != 0,
            plugged_in: s.ac_line_status == 1,
            has_battery: true,
        })
    }

    pub fn kill_process(pid: u32) -> Result<(), String> {
        const PROCESS_TERMINATE: u32 = 0x0001;
        let handle = unsafe { OpenProcess(PROCESS_TERMINATE, 0, pid) };
        if handle.is_null() {
            let code = unsafe { GetLastError() };
            return Err(if code == 5 {
                "Access denied. This process may need administrator rights or may be protected by Windows.".into()
            } else {
                format!("Could not open the process (Windows error {code}).")
            });
        }
        let ok = unsafe { TerminateProcess(handle, 1) };
        let err = if ok == 0 { Some(unsafe { GetLastError() }) } else { None };
        unsafe { CloseHandle(handle) };
        match err {
            None => Ok(()),
            Some(code) => Err(format!("Windows could not end the process (error {code}).")),
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::BatteryStatus;

    pub fn recycle_paths(_paths: &[String]) -> Result<(), String> {
        Err("Recycle Bin integration is only available on Windows.".into())
    }
    pub fn empty_recycle_bin() -> Result<(), String> {
        Err("Recycle Bin integration is only available on Windows.".into())
    }
    pub fn battery_status() -> Option<BatteryStatus> {
        None
    }
    pub fn kill_process(_pid: u32) -> Result<(), String> {
        Err("Ending processes is only available on Windows.".into())
    }
}

pub use imp::{battery_status, empty_recycle_bin, kill_process, recycle_paths};
