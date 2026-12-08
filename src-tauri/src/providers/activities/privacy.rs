//! Microphone and camera privacy watcher and global mute toggle.
//!
//! Uses Windows Core Audio (WASAPI `eCapture`) for active microphone sessions
//! and Windows CapabilityAccessManager (`ConsentStore\webcam`) for active camera
//! access, surfacing an amber indicator for microphone and green for camera,
//! with each capturing application's name and icon.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::time::Duration;

use serde::Serialize;
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::Media::Audio::Endpoints::{IAudioEndpointVolume, IAudioMeterInformation};
use windows::Win32::Media::Audio::{
    AudioSessionStateActive, DEVICE_STATE_ACTIVE, IAudioSessionControl2, IAudioSessionManager2,
    IMMDeviceEnumerator, MMDeviceEnumerator, eCapture, eConsole, eMultimedia,
};
use windows::Win32::System::Com::{
    CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree,
};
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
};
use windows::core::Interface;

use super::{Activities, Activity, GREEN, ORANGE, RED};
use crate::i18n;
use crate::providers::{now_ms, process};

const POLL: Duration = Duration::from_millis(1500);

const HKEY_CURRENT_USER: isize = -2147483647; // 0x80000001
const KEY_READ: u32 = 0x20019;
const REG_QWORD: u32 = 11;
const ERROR_SUCCESS: u32 = 0;

type Hkey = isize;

#[link(name = "advapi32")]
unsafe extern "system" {
    fn RegOpenKeyExW(
        hkey: Hkey,
        lpsubkey: *const u16,
        uloptions: u32,
        samdesired: u32,
        phkresult: *mut Hkey,
    ) -> u32;
    fn RegEnumKeyExW(
        hkey: Hkey,
        dwindex: u32,
        lpname: *mut u16,
        lpcchname: *mut u32,
        lpreserved: *mut u32,
        lpclass: *mut u16,
        lpcchclass: *mut u32,
        lpftlastwritetime: *mut u8,
    ) -> u32;
    fn RegQueryValueExW(
        hkey: Hkey,
        lpvaluename: *const u16,
        lpreserved: *mut u32,
        lptype: *mut u32,
        lpdata: *mut u8,
        lpcbdata: *mut u32,
    ) -> u32;
    fn RegCloseKey(hkey: Hkey) -> u32;
}

#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CapturingApp {
    pub pid: u32,
    pub name: String,
    pub icon: Option<String>,
    pub kind: String, // "mic", "camera", or "both"
    pub peak: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PrivacyState {
    pub mic_active: bool,
    pub camera_active: bool,
    pub mic_muted: bool,
    pub apps: Vec<CapturingApp>,
}

/// Checks whether the default microphone is currently muted.
pub fn is_mic_muted() -> bool {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let Ok(enumerator) =
            CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL)
        else {
            return false;
        };
        let Ok(endpoint) = enumerator
            .GetDefaultAudioEndpoint(eCapture, eConsole)
            .or_else(|_| enumerator.GetDefaultAudioEndpoint(eCapture, eMultimedia))
        else {
            return false;
        };
        let Ok(volume) = endpoint.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None) else {
            return false;
        };
        volume.GetMute().map(|m| m.as_bool()).unwrap_or(false)
    }
}

/// Sets mute on the default recording endpoint and shows an island alert.
pub fn set_mic_mute(muted: bool) -> Option<bool> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
        let endpoint: IAudioEndpointVolume = enumerator
            .GetDefaultAudioEndpoint(eCapture, eConsole)
            .or_else(|_| enumerator.GetDefaultAudioEndpoint(eCapture, eMultimedia))
            .ok()?
            .Activate(CLSCTX_ALL, None)
            .ok()?;
        endpoint.SetMute(muted, std::ptr::null()).ok()?;

        if let Some(activities) = super::handle() {
            let app = activities.app();
            let (title, glyph, color) = if muted {
                (i18n::t(app, "system.privacy.micOff"), "mute", RED)
            } else {
                (i18n::t(app, "system.privacy.micOn"), "mic", GREEN)
            };
            activities.upsert(Activity {
                id: "privacy-mute-alert".into(),
                title,
                icon: Some(glyph.into()),
                color: Some(color.into()),
                priority: 95,
                source: "privacy".into(),
                expires_at: Some(now_ms() + 1800),
                expand: true,
                ..Default::default()
            });
            activities.update_privacy_mute(muted);
        }
        Some(muted)
    }
}

/// Toggles mute on the default recording endpoint and shows an island alert.
pub fn toggle_mic_mute() -> Option<bool> {
    let current = is_mic_muted();
    set_mic_mute(!current)
}

#[derive(Debug, Clone)]
struct MicEntry {
    pid: u32,
    path_lower: String,
    name: String,
    icon: Option<String>,
    peak: f32,
}

#[derive(Debug, Clone)]
struct CamEntry {
    pid: u32,
    path_lower: String,
    name: String,
    icon: Option<String>,
}

/// Lists active microphone sessions via WASAPI `eCapture`.
fn active_mic_entries() -> Vec<MicEntry> {
    let mut entries = Vec::new();
    let current_pid = std::process::id();
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let Ok(enumerator) =
            CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL)
        else {
            return entries;
        };
        let Ok(devices) = enumerator.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE) else {
            return entries;
        };
        let count = devices.GetCount().unwrap_or(0);
        let mut seen = HashSet::new();

        for i in 0..count {
            let Ok(device) = devices.Item(i) else {
                continue;
            };
            let Ok(manager) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else {
                continue;
            };
            let Ok(sessions) = manager.GetSessionEnumerator() else {
                continue;
            };
            let scount = sessions.GetCount().unwrap_or(0);

            for j in 0..scount {
                let Ok(session) = sessions.GetSession(j) else {
                    continue;
                };
                if session.GetState().ok() != Some(AudioSessionStateActive) {
                    continue;
                }
                let Ok(control) = session.cast::<IAudioSessionControl2>() else {
                    continue;
                };
                let Some(pid) = control
                    .GetProcessId()
                    .ok()
                    .filter(|&p| p != 0 && p != current_pid)
                else {
                    continue;
                };
                if !seen.insert(pid) {
                    continue;
                }
                let Some(path) = process::exe_path(pid) else {
                    continue;
                };
                let path_lower = path.to_string_lossy().to_lowercase();
                let name = process::app_name(&path);
                let icon = process::app_icon(&path);
                let peak = if let Ok(meter) = session.cast::<IAudioMeterInformation>() {
                    meter.GetPeakValue().unwrap_or(0.0)
                } else {
                    0.0
                };
                entries.push(MicEntry {
                    pid,
                    path_lower,
                    name,
                    icon,
                    peak,
                });
            }
            if let Ok(raw) = device.GetId() {
                CoTaskMemFree(Some(raw.0 as _));
            }
        }
    }
    entries
}

/// Snapshot of currently running process `(lowercase_exe_path -> (pid, PathBuf))`,
/// excluding the island's own process.
fn running_processes_by_path() -> HashMap<String, (u32, PathBuf)> {
    let mut map = HashMap::new();
    let current_pid = std::process::id();
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return map;
        };
        let mut entry = PROCESSENTRY32W {
            dwSize: size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut more = Process32FirstW(snapshot, &mut entry).is_ok();
        while more {
            let pid = entry.th32ProcessID;
            if pid != 0 && pid != current_pid && let Some(path) = process::exe_path(pid) {
                map.entry(path.to_string_lossy().to_lowercase())
                    .or_insert((pid, path));
            }
            more = Process32NextW(snapshot, &mut entry).is_ok();
        }
        let _ = CloseHandle(snapshot);
    }
    map
}

fn wide_z(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn reg_open_hkcu(subkey: &str) -> Option<Hkey> {
    let mut hkey: Hkey = 0;
    let rc = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            wide_z(subkey).as_ptr(),
            0,
            KEY_READ,
            &mut hkey,
        )
    };
    (rc == ERROR_SUCCESS).then_some(hkey)
}

fn reg_subkeys(parent: Hkey) -> Vec<String> {
    let mut names = Vec::new();
    let mut index = 0u32;
    loop {
        let mut buf = [0u16; 512];
        let mut len = buf.len() as u32;
        let rc = unsafe {
            RegEnumKeyExW(
                parent,
                index,
                buf.as_mut_ptr(),
                &mut len,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if rc != ERROR_SUCCESS {
            break;
        }
        names.push(String::from_utf16_lossy(&buf[..len as usize]));
        index += 1;
    }
    names
}

fn reg_qword(hkey: Hkey, value_name: &str) -> Option<u64> {
    let mut ty = 0u32;
    let mut val = 0u64;
    let mut size = size_of::<u64>() as u32;
    let rc = unsafe {
        RegQueryValueExW(
            hkey,
            wide_z(value_name).as_ptr(),
            std::ptr::null_mut(),
            &mut ty,
            (&raw mut val).cast::<u8>(),
            &mut size,
        )
    };
    (rc == ERROR_SUCCESS && ty == REG_QWORD && size == 8).then_some(val)
}

fn is_consent_active(hkey: Hkey) -> bool {
    let start = reg_qword(hkey, "LastUsedTimeStart").unwrap_or(0);
    let stop = reg_qword(hkey, "LastUsedTimeStop").unwrap_or(u64::MAX);
    start > 0 && stop == 0
}

fn decode_non_packaged_path(subkey: &str) -> String {
    subkey.replace('#', "\\")
}

fn packaged_display_name(subkey: &str) -> String {
    let base = subkey.split('_').next().unwrap_or(subkey);
    let tail = base.rsplit('.').next().unwrap_or(base);
    if tail.eq_ignore_ascii_case("windowscamera") {
        "Camera".to_string()
    } else {
        tail.to_string()
    }
}

/// Lists applications actively using the webcam via Windows CapabilityAccessManager.
fn active_camera_entries(running: &HashMap<String, (u32, PathBuf)>) -> Vec<CamEntry> {
    const BASE: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\webcam";
    let mut out = Vec::new();
    let Some(root) = reg_open_hkcu(BASE) else {
        return out;
    };

    for sub in reg_subkeys(root) {
        if sub.eq_ignore_ascii_case("NonPackaged") {
            let np_key_path = format!(r"{BASE}\NonPackaged");
            if let Some(np) = reg_open_hkcu(&np_key_path) {
                for app_sub in reg_subkeys(np) {
                    let full = format!(r"{np_key_path}\{app_sub}");
                    if let Some(h) = reg_open_hkcu(&full) {
                        let active = is_consent_active(h);
                        unsafe { RegCloseKey(h) };
                        if active {
                            let decoded = decode_non_packaged_path(&app_sub);
                            let path_lower = decoded.to_lowercase();
                            if let Some((pid, path)) = running.get(&path_lower) {
                                out.push(CamEntry {
                                    pid: *pid,
                                    path_lower,
                                    name: process::app_name(path),
                                    icon: process::app_icon(path),
                                });
                            }
                        }
                    }
                }
                unsafe { RegCloseKey(np) };
            }
            continue;
        }

        let full = format!(r"{BASE}\{sub}");
        if let Some(h) = reg_open_hkcu(&full) {
            let active = is_consent_active(h);
            unsafe { RegCloseKey(h) };
            if active {
                let name = packaged_display_name(&sub);
                let stem = sub.split('_').next().unwrap_or(&sub).to_lowercase();
                let matched = running
                    .iter()
                    .find(|(p, _)| p.contains(&stem))
                    .map(|(p, (pid, path))| (*pid, p.clone(), process::app_icon(path)));
                let (pid, path_lower, icon) = matched.unwrap_or((0, format!("pkg:{stem}"), None));
                out.push(CamEntry {
                    pid,
                    path_lower,
                    name,
                    icon,
                });
            }
        }
    }

    unsafe { RegCloseKey(root) };
    out
}

fn merge_capture_apps(mics: Vec<MicEntry>, cams: Vec<CamEntry>) -> Vec<CapturingApp> {
    let mut apps = Vec::new();
    let mut used_cams = vec![false; cams.len()];

    for mic in mics {
        let cam_idx = cams
            .iter()
            .enumerate()
            .position(|(i, c)| !used_cams[i] && ((c.pid != 0 && c.pid == mic.pid) || c.path_lower == mic.path_lower));
        let kind = if let Some(idx) = cam_idx {
            used_cams[idx] = true;
            "both".to_string()
        } else {
            "mic".to_string()
        };
        apps.push(CapturingApp {
            pid: mic.pid,
            name: mic.name,
            icon: mic.icon,
            kind,
            peak: mic.peak,
        });
    }

    for (i, cam) in cams.into_iter().enumerate() {
        if used_cams[i] {
            continue;
        }
        apps.push(CapturingApp {
            pid: cam.pid,
            name: cam.name,
            icon: cam.icon,
            kind: "camera".to_string(),
            peak: 0.0,
        });
    }

    apps
}

/// Lists all non-island applications currently actively capturing audio or video.
pub fn active_capture_apps() -> Vec<CapturingApp> {
    let mics = active_mic_entries();
    let running = running_processes_by_path();
    let cams = active_camera_entries(&running);
    merge_capture_apps(mics, cams)
}

/// Watches for recording devices becoming active/idle.
pub fn watch(activities: Activities) {
    let mut was_active = false;
    let mut last_activity_desc: Option<(String, String, Option<String>, &'static str)> = None;

    loop {
        let apps = active_capture_apps();
        let mic_muted = is_mic_muted();
        let mic_active = apps.iter().any(|a| a.kind == "mic" || a.kind == "both");
        let camera_active = apps.iter().any(|a| a.kind == "camera" || a.kind == "both");

        let state = PrivacyState {
            mic_active,
            camera_active,
            mic_muted,
            apps: apps.clone(),
        };
        activities.update_privacy(state);

        if !apps.is_empty() {
            let names = apps
                .iter()
                .map(|a| a.name.as_str())
                .collect::<Vec<_>>()
                .join(", ");
            let image = apps.first().and_then(|a| a.icon.clone());
            let app = activities.app();

            let (title_key, icon, color) = if camera_active && mic_active {
                ("system.privacy.camMic", "video", GREEN)
            } else if camera_active {
                ("system.privacy.camOnly", "video", GREEN)
            } else if mic_muted {
                ("system.privacy.micMuted", "mute", RED)
            } else {
                ("system.privacy.micOn", "mic", ORANGE)
            };
            let title = i18n::t(app, title_key);
            let caption = i18n::t(app, "system.privacy.using");

            let current_desc = (title.clone(), names.clone(), image.clone(), color);
            if !was_active || last_activity_desc.as_ref() != Some(&current_desc) {
                activities.upsert(Activity {
                    id: "privacy-mic".into(),
                    title,
                    subtitle: Some(names),
                    caption: Some(caption),
                    icon: Some(icon.into()),
                    image,
                    color: Some(color.into()),
                    priority: 75,
                    source: "privacy".into(),
                    expires_at: None,
                    ..Default::default()
                });
                last_activity_desc = Some(current_desc);
                was_active = true;
            }
        } else if was_active {
            activities.remove("privacy-mic");
            last_activity_desc = None;
            was_active = false;
        }
        std::thread::sleep(POLL);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn audio_only_conference_app_stays_mic() {
        let mics = vec![MicEntry {
            pid: 101,
            path_lower: r"c:\program files\zoom\bin\zoom.exe".into(),
            name: "Zoom".into(),
            icon: None,
            peak: 0.25,
        }];
        let apps = merge_capture_apps(mics, vec![]);
        assert_eq!(apps.len(), 1);
        assert_eq!(apps[0].kind, "mic");
    }

    #[test]
    fn camera_only_app_is_detected() {
        let cams = vec![CamEntry {
            pid: 202,
            path_lower: r"c:\windows\systemapps\windowscamera.exe".into(),
            name: "Camera".into(),
            icon: None,
        }];
        let apps = merge_capture_apps(vec![], cams);
        assert_eq!(apps.len(), 1);
        assert_eq!(apps[0].kind, "camera");
    }

    #[test]
    fn matching_mic_and_camera_merges_to_both() {
        let path = r"c:\program files\obs-studio\bin\64bit\obs64.exe".to_string();
        let mics = vec![MicEntry {
            pid: 303,
            path_lower: path.clone(),
            name: "OBS Studio".into(),
            icon: None,
            peak: 0.5,
        }];
        let cams = vec![CamEntry {
            pid: 303,
            path_lower: path,
            name: "OBS Studio".into(),
            icon: None,
        }];
        let apps = merge_capture_apps(mics, cams);
        assert_eq!(apps.len(), 1);
        assert_eq!(apps[0].kind, "both");
    }

    #[test]
    fn decodes_non_packaged_registry_subkey() {
        assert_eq!(
            decode_non_packaged_path("C:#Program Files#Google#Chrome#chrome.exe"),
            r"C:\Program Files\Google\Chrome\chrome.exe"
        );
    }
}
