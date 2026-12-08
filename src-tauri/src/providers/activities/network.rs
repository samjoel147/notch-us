//! Network & radio state watchers: Wi-Fi connectivity/SSID changes (`wlanapi.dll`)
//! and Windows Airplane Mode (`SystemRadioState` registry key).

use std::ffi::c_void;
use std::time::Duration;

use windows::Win32::Foundation::{HANDLE, HMODULE};
use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
use windows::core::{GUID, PCSTR, w};

use super::{Activities, Activity, BLUE, ORANGE, RED};
use crate::i18n;

const POLL: Duration = Duration::from_millis(1200);
const SHOW_FOR: Duration = Duration::from_secs(4);

const WLAN_INTF_OPCODE_CURRENT_CONNECTION: u32 = 7;
const WLAN_INTERFACE_STATE_CONNECTED: u32 = 1;

const HKEY_LOCAL_MACHINE: isize = -2147483646; // 0x80000002
const KEY_READ: u32 = 0x20019;
const KEY_WOW64_64KEY: u32 = 0x0100;
const REG_DWORD: u32 = 4;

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

#[repr(C)]
struct WlanInterfaceInfo {
    interface_guid: GUID,
    str_interface_description: [u16; 256],
    is_state: u32,
}

#[repr(C)]
struct WlanInterfaceInfoList {
    dw_number_of_items: u32,
    dw_index: u32,
    interface_info: [WlanInterfaceInfo; 1],
}

#[repr(C)]
struct Dot11Ssid {
    u_ssid_length: u32,
    uc_ssid: [u8; 32],
}

#[repr(C)]
struct WlanConnectionAttributes {
    is_state: u32,
    wlan_connection_mode: u32,
    str_profile_name: [u16; 256],
    dot11_ssid: Dot11Ssid,
}

type WlanOpenHandleFn = unsafe extern "system" fn(u32, *mut c_void, *mut u32, *mut HANDLE) -> u32;
type WlanCloseHandleFn = unsafe extern "system" fn(HANDLE, *mut c_void) -> u32;
type WlanFreeMemoryFn = unsafe extern "system" fn(*mut c_void);
type WlanEnumInterfacesFn =
    unsafe extern "system" fn(HANDLE, *mut c_void, *mut *mut WlanInterfaceInfoList) -> u32;
type WlanQueryInterfaceFn = unsafe extern "system" fn(
    HANDLE,
    *const GUID,
    u32,
    *mut c_void,
    *mut u32,
    *mut *mut c_void,
    *mut u32,
) -> u32;

struct WlanApi {
    _module: HMODULE,
    open_handle: WlanOpenHandleFn,
    close_handle: WlanCloseHandleFn,
    free_memory: WlanFreeMemoryFn,
    enum_interfaces: WlanEnumInterfacesFn,
    query_interface: WlanQueryInterfaceFn,
}

impl WlanApi {
    fn load() -> Option<Self> {
        unsafe {
            let module = LoadLibraryW(w!("wlanapi.dll")).ok()?;
            let sym = |name: PCSTR| -> Option<*const ()> {
                GetProcAddress(module, name).map(|f| f as *const ())
            };
            Some(Self {
                _module: module,
                open_handle: std::mem::transmute::<*const (), WlanOpenHandleFn>(sym(
                    windows::core::s!("WlanOpenHandle"),
                )?),
                close_handle: std::mem::transmute::<*const (), WlanCloseHandleFn>(sym(
                    windows::core::s!("WlanCloseHandle"),
                )?),
                free_memory: std::mem::transmute::<*const (), WlanFreeMemoryFn>(sym(
                    windows::core::s!("WlanFreeMemory"),
                )?),
                enum_interfaces: std::mem::transmute::<*const (), WlanEnumInterfacesFn>(sym(
                    windows::core::s!("WlanEnumInterfaces"),
                )?),
                query_interface: std::mem::transmute::<*const (), WlanQueryInterfaceFn>(sym(
                    windows::core::s!("WlanQueryInterface"),
                )?),
            })
        }
    }

    fn status(&self) -> Option<(bool, Option<String>)> {
        unsafe {
            let mut version = 0u32;
            let mut handle = HANDLE::default();
            if (self.open_handle)(2, std::ptr::null_mut(), &mut version, &mut handle) != 0 {
                return None;
            }
            let result = self.read_interfaces(handle);
            let _ = (self.close_handle)(handle, std::ptr::null_mut());
            result
        }
    }

    unsafe fn read_interfaces(&self, handle: HANDLE) -> Option<(bool, Option<String>)> {
        let mut list: *mut WlanInterfaceInfoList = std::ptr::null_mut();
        if unsafe { (self.enum_interfaces)(handle, std::ptr::null_mut(), &mut list) } != 0
            || list.is_null()
        {
            return None;
        }
        let count = unsafe { (*list).dw_number_of_items } as usize;
        let out = if count == 0 {
            None
        } else {
            let items = unsafe {
                std::slice::from_raw_parts((*list).interface_info.as_ptr(), count)
            };
            let connected = items
                .iter()
                .find(|info| info.is_state == WLAN_INTERFACE_STATE_CONNECTED);
            match connected {
                Some(info) => {
                    let ssid = unsafe { self.query_ssid(handle, &info.interface_guid) };
                    Some((true, ssid))
                }
                None => Some((false, None)),
            }
        };
        unsafe { (self.free_memory)(list.cast()) };
        out
    }

    unsafe fn query_ssid(&self, handle: HANDLE, guid: &GUID) -> Option<String> {
        let mut size = 0u32;
        let mut data: *mut c_void = std::ptr::null_mut();
        let rc = unsafe {
            (self.query_interface)(
                handle,
                guid,
                WLAN_INTF_OPCODE_CURRENT_CONNECTION,
                std::ptr::null_mut(),
                &mut size,
                &mut data,
                std::ptr::null_mut(),
            )
        };
        if rc != 0 || data.is_null() {
            return None;
        }
        let ssid = if size as usize >= std::mem::size_of::<WlanConnectionAttributes>() {
            let attrs = unsafe { &*(data.cast::<WlanConnectionAttributes>()) };
            let len = (attrs.dot11_ssid.u_ssid_length as usize).min(32);
            if len > 0 {
                Some(
                    String::from_utf8_lossy(&attrs.dot11_ssid.uc_ssid[..len])
                        .trim()
                        .to_string(),
                )
            } else {
                let end = attrs
                    .str_profile_name
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(attrs.str_profile_name.len());
                let profile = String::from_utf8_lossy_from_utf16(&attrs.str_profile_name[..end]);
                (!profile.is_empty()).then_some(profile)
            }
        } else {
            None
        };
        unsafe { (self.free_memory)(data) };
        ssid.filter(|s| !s.is_empty())
    }
}

trait Utf16Lossy {
    fn from_utf8_lossy_from_utf16(units: &[u16]) -> String;
}

impl Utf16Lossy for String {
    fn from_utf8_lossy_from_utf16(units: &[u16]) -> String {
        String::from_utf16_lossy(units).trim().to_string()
    }
}

pub fn watch(activities: Activities) {
    let wlan = WlanApi::load();
    let mut last_wifi: Option<(bool, Option<String>)> = None;
    let mut last_airplane: Option<bool> = None;

    loop {
        if let Some(api) = wlan.as_ref()
            && let Some(current) = api.status()
        {
            if let Some(prev) = &last_wifi
                && (prev.0 != current.0 || (current.0 && prev.1 != current.1))
            {
                show_wifi(&activities, current.0, current.1.clone().or_else(|| prev.1.clone()));
            }
            last_wifi = Some(current);
        }

        if let Some(airplane) = read_airplane_mode() {
            if let Some(prev) = last_airplane
                && prev != airplane
            {
                show_airplane(&activities, airplane);
            }
            last_airplane = Some(airplane);
        }

        std::thread::sleep(POLL);
    }
}

fn read_airplane_mode() -> Option<bool> {
    let subkey: Vec<u16> =
        "SYSTEM\\CurrentControlSet\\Control\\RadioManagement\\SystemRadioState\0"
            .encode_utf16()
            .collect();
    let mut hkey: Hkey = 0;
    let rc = unsafe {
        RegOpenKeyExW(
            HKEY_LOCAL_MACHINE,
            subkey.as_ptr(),
            0,
            KEY_READ | KEY_WOW64_64KEY,
            &mut hkey,
        )
    };
    if rc != 0 {
        return None;
    }
    let mut ty = 0u32;
    let mut val = 0u32;
    let mut size = std::mem::size_of::<u32>() as u32;
    let empty: [u16; 1] = [0];
    let qrc = unsafe {
        RegQueryValueExW(
            hkey,
            empty.as_ptr(),
            std::ptr::null_mut(),
            &mut ty,
            (&raw mut val).cast::<u8>(),
            &mut size,
        )
    };
    unsafe { RegCloseKey(hkey) };
    if qrc == 0 && ty == REG_DWORD {
        Some(val != 0)
    } else {
        None
    }
}

fn show_wifi(activities: &Activities, connected: bool, ssid: Option<String>) {
    let app = activities.app();
    let id = if connected {
        "system.wifi.connected"
    } else {
        "system.wifi.disconnected"
    };
    let mut alert = Activity::alert(id, "network", SHOW_FOR);
    alert.title = i18n::t(
        app,
        if connected {
            "system.wifi.connected"
        } else {
            "system.wifi.disconnected"
        },
    );
    alert.subtitle = ssid;
    alert.icon = Some(if connected { "wifi" } else { "wifi_off" }.into());
    alert.color = Some(if connected { BLUE } else { RED }.into());
    alert.priority = 75;
    alert.expand = true;
    activities.upsert(alert);
}

fn show_airplane(activities: &Activities, active: bool) {
    let app = activities.app();
    let id = if active {
        "system.airplane.on"
    } else {
        "system.airplane.off"
    };
    let mut alert = Activity::alert(id, "airplane", SHOW_FOR);
    alert.title = i18n::t(
        app,
        if active {
            "system.airplane.on"
        } else {
            "system.airplane.off"
        },
    );
    alert.icon = Some(if active { "plane" } else { "plane_off" }.into());
    alert.color = active.then(|| ORANGE.into());
    alert.priority = 75;
    alert.expand = true;
    activities.upsert(alert);
}
