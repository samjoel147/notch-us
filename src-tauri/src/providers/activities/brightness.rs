//! Display brightness watcher: emits a level alert when screen brightness changes.
//!
//! Uses `\\.\LCD` (`IOCTL_VIDEO_QUERY_DISPLAY_BRIGHTNESS`) for built-in laptop/tablet
//! panels, falling back to DDC/CI (`GetMonitorBrightness`) for external monitors.

use std::ffi::c_void;
use std::time::Duration;

use windows::Win32::Devices::Display::{
    DestroyPhysicalMonitors, GetMonitorBrightness, GetNumberOfPhysicalMonitorsFromHMONITOR,
    GetPhysicalMonitorsFromHMONITOR, PHYSICAL_MONITOR,
};
use windows::Win32::Foundation::{CloseHandle, HANDLE, POINT};
use windows::Win32::Graphics::Gdi::{MONITOR_DEFAULTTOPRIMARY, MonitorFromPoint};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, FILE_ATTRIBUTE_NORMAL, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
};
use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
use windows::core::w;

use super::{Activities, Activity, Style};
use crate::i18n;

const LCD_POLL: Duration = Duration::from_millis(160);
const DDCCI_POLL: Duration = Duration::from_millis(1200);
const SHOW_FOR: Duration = Duration::from_millis(1600);
const IOCTL_VIDEO_QUERY_DISPLAY_BRIGHTNESS: u32 = 0x0023_0498;
const GENERIC_READ_ACCESS: u32 = 0x8000_0000;

#[repr(C)]
#[derive(Default)]
struct DisplayBrightness {
    uc_display_policy: u8,
    uc_ac_brightness: u8,
    uc_dc_brightness: u8,
}

#[link(name = "kernel32")]
unsafe extern "system" {
    fn DeviceIoControl(
        hdevice: HANDLE,
        dwiocontrolcode: u32,
        lpinbuffer: *const c_void,
        ninbuffersize: u32,
        lpoutbuffer: *mut c_void,
        noutbuffersize: u32,
        lpbytesreturned: *mut u32,
        lpoverlapped: *mut c_void,
    ) -> i32;
}

pub fn watch(activities: Activities) {
    let mut last: Option<u8> = None;
    let mut use_lcd = true;
    loop {
        let reading = if use_lcd {
            match read_lcd() {
                Some(v) => Some(v),
                None => {
                    use_lcd = false;
                    read_ddcci()
                }
            }
        } else {
            read_ddcci()
        };

        if let Some(level) = reading {
            if let Some(prev) = last
                && prev != level
            {
                show(&activities, level);
            }
            last = Some(level);
        }

        std::thread::sleep(if use_lcd { LCD_POLL } else { DDCCI_POLL });
    }
}

fn read_lcd() -> Option<u8> {
    unsafe {
        let handle = CreateFileW(
            w!("\\\\.\\LCD"),
            GENERIC_READ_ACCESS,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            None,
            OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL,
            None,
        )
        .ok()?;
        let mut out = DisplayBrightness::default();
        let mut bytes = 0u32;
        let ok = DeviceIoControl(
            handle,
            IOCTL_VIDEO_QUERY_DISPLAY_BRIGHTNESS,
            std::ptr::null(),
            0,
            (&raw mut out).cast::<c_void>(),
            std::mem::size_of::<DisplayBrightness>() as u32,
            &raw mut bytes,
            std::ptr::null_mut(),
        );
        let _ = CloseHandle(handle);
        if ok == 0 || bytes < std::mem::size_of::<DisplayBrightness>() as u32 {
            return None;
        }
        let on_ac = {
            let mut status = SYSTEM_POWER_STATUS::default();
            GetSystemPowerStatus(&mut status).is_ok() && status.ACLineStatus == 1
        };
        let level = match out.uc_display_policy {
            1 => out.uc_ac_brightness,
            2 => out.uc_dc_brightness,
            _ if on_ac => out.uc_ac_brightness,
            _ => out.uc_dc_brightness,
        };
        Some(level.min(100))
    }
}

fn read_ddcci() -> Option<u8> {
    unsafe {
        let hmon = MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY);
        if hmon.is_invalid() {
            return None;
        }
        let mut count = 0u32;
        if GetNumberOfPhysicalMonitorsFromHMONITOR(hmon, &mut count).is_err() || count == 0 {
            return None;
        }
        let mut monitors = vec![PHYSICAL_MONITOR::default(); count as usize];
        if GetPhysicalMonitorsFromHMONITOR(hmon, &mut monitors).is_err() {
            return None;
        }
        let mut result = None;
        if let Some(first) = monitors.first() {
            let (mut min_b, mut cur_b, mut max_b) = (0u32, 0u32, 0u32);
            if GetMonitorBrightness(first.hPhysicalMonitor, &mut min_b, &mut cur_b, &mut max_b) != 0
                && max_b > min_b
            {
                let pct = ((cur_b.saturating_sub(min_b) as f64) / ((max_b - min_b) as f64) * 100.0)
                    .round()
                    .clamp(0.0, 100.0) as u8;
                result = Some(pct);
            }
        }
        let _ = DestroyPhysicalMonitors(&monitors);
        result
    }
}

fn show(activities: &Activities, level: u8) {
    let app = activities.app();
    let mut alert = Activity::alert("system.brightness", "brightness", SHOW_FOR);
    alert.title = i18n::t(app, "system.brightness.title");
    alert.icon = Some("brightness".into());
    alert.progress = Some(level as f64 / 100.0);
    alert.priority = 90;
    alert.style = Style::Level;
    activities.upsert(alert);
}
