//! Picture-in-picture: the YouTube video pinned out of the island into a small
//! always-on-top window you can drag anywhere. It snaps to screen edges and
//! corners, resizes with the mouse wheel (keeping 16:9), and remembers where
//! it was left. The page itself is `src/pip/PipApp.tsx`.

use serde_json::json;
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder,
    WindowEvent,
};

pub const PIP_LABEL: &str = "pip";
pub const CHANGED_EVENT: &str = "pip://changed";

const X_KEY: &str = "pip.x";
const Y_KEY: &str = "pip.y";
const WIDTH_KEY: &str = "pip.width";
const DEFAULT_WIDTH: f64 = 400.0;
const MIN_WIDTH: f64 = 240.0;
const MAX_WIDTH: f64 = 960.0;
/// Edges closer than this (logical px) pull the window in.
const SNAP: f64 = 28.0;
const MARGIN: f64 = 16.0;

fn setting(app: &AppHandle, key: &str) -> Option<f64> {
    app.state::<crate::settings::Settings>().get(key)?.as_f64()
}

fn width(app: &AppHandle) -> f64 {
    setting(app, WIDTH_KEY)
        .unwrap_or(DEFAULT_WIDTH)
        .clamp(MIN_WIDTH, MAX_WIDTH)
}

#[tauri::command]
pub fn is_pip_open(app: AppHandle) -> bool {
    app.get_webview_window(PIP_LABEL).is_some()
}

#[tauri::command]
pub fn open_pip(app: AppHandle) -> Result<(), String> {
    static OPENING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if let Some(win) = app.get_webview_window(PIP_LABEL) {
        return win.set_focus().map_err(|e| e.to_string());
    }
    if OPENING.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return Ok(());
    }
    // Building a webview from a sync command deadlocks on Windows (see settings.rs).
    std::thread::spawn(move || {
        struct Guard;
        impl Drop for Guard {
            fn drop(&mut self) {
                OPENING.store(false, std::sync::atomic::Ordering::SeqCst);
            }
        }
        let _guard = Guard;
        if let Err(e) = create(&app) {
            log::error!("pip window: {e}");
        }
    });
    Ok(())
}

#[tauri::command]
pub fn close_pip(app: AppHandle) {
    if let Some(win) = app.get_webview_window(PIP_LABEL) {
        let _ = win.close();
    }
}

fn clamp_to_area(
    x: i32,
    y: i32,
    win_w: u32,
    win_h: u32,
    area: &tauri::PhysicalRect<i32, u32>,
) -> PhysicalPosition<i32> {
    let max_x = (area.position.x + area.size.width as i32 - win_w as i32).max(area.position.x);
    let max_y = (area.position.y + area.size.height as i32 - win_h as i32).max(area.position.y);
    PhysicalPosition::new(x.clamp(area.position.x, max_x), y.clamp(area.position.y, max_y))
}

fn monitor_for_saved_pos(
    win: &tauri::WebviewWindow,
    x: i32,
    y: i32,
    w: u32,
    h: u32,
) -> Option<tauri::Monitor> {
    let monitors = win.available_monitors().unwrap_or_default();
    let r = x + w as i32;
    let b = y + h as i32;
    monitors
        .into_iter()
        .find(|m| {
            let a = m.work_area();
            let ar = a.position.x + a.size.width as i32;
            let ab = a.position.y + a.size.height as i32;
            r > a.position.x && x < ar && b > a.position.y && y < ab
        })
        .or_else(|| win.primary_monitor().ok().flatten())
}

fn create(app: &AppHandle) -> tauri::Result<()> {
    let w = width(app);
    let title = format!("Notch Us — {}", crate::i18n::t(app, "music.title"));
    let win = WebviewWindowBuilder::new(app, PIP_LABEL, WebviewUrl::App("index.html".into()))
        .title(title)
        .inner_size(w, w * 9.0 / 16.0)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(true)
        .focused(false)
        .visible(false)
        .background_color(tauri::webview::Color(0, 0, 0, 255))
        .additional_browser_args(crate::memory::BROWSER_ARGS)
        .build()?;

    let position = match (setting(app, X_KEY), setting(app, Y_KEY)) {
        (Some(x), Some(y)) => {
            let (sx, sy) = (x as i32, y as i32);
            let approx_size = win.outer_size()?;
            if let Some(target_mon) =
                monitor_for_saved_pos(&win, sx, sy, approx_size.width, approx_size.height)
            {
                let area = target_mon.work_area();
                // Move to the target monitor first so scale_factor reflects that monitor's DPI.
                let pre = clamp_to_area(sx, sy, approx_size.width, approx_size.height, area);
                let _ = win.set_position(pre);
                let scale = win.scale_factor()?;
                let phys = PhysicalSize::new(
                    (w * scale).round() as u32,
                    (w * 9.0 / 16.0 * scale).round() as u32,
                );
                let _ = win.set_size(phys);
                let actual = win.outer_size().unwrap_or(phys);
                clamp_to_area(sx, sy, actual.width, actual.height, area)
            } else {
                PhysicalPosition::new(100, 100)
            }
        }
        // Bottom-right corner of the primary screen's work area.
        _ => match win.primary_monitor()? {
            Some(m) => {
                let area = m.work_area();
                let _ = win.set_position(area.position);
                let scale = win.scale_factor().unwrap_or_else(|_| m.scale_factor());
                let phys = PhysicalSize::new(
                    (w * scale).round() as u32,
                    (w * 9.0 / 16.0 * scale).round() as u32,
                );
                let _ = win.set_size(phys);
                let size = win.outer_size().unwrap_or(phys);
                let margin = (MARGIN * scale) as i32;
                clamp_to_area(
                    area.position.x + area.size.width as i32 - size.width as i32 - margin,
                    area.position.y + area.size.height as i32 - size.height as i32 - margin,
                    size.width,
                    size.height,
                    area,
                )
            }
            None => PhysicalPosition::new(100, 100),
        },
    };
    win.set_position(position)?;
    win.show()?;

    let handle = app.clone();
    win.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            let _ = handle.emit(CHANGED_EVENT, false);
        }
    });
    let _ = app.emit(CHANGED_EVENT, true);
    Ok(())
}

/// After a drag: pull the window to nearby edges and remember where it is.
#[tauri::command]
pub fn pip_snap(app: AppHandle) -> Result<(), String> {
    let win = app.get_webview_window(PIP_LABEL).ok_or("no pip window")?;
    let (pos, size, scale) = (
        win.outer_position().map_err(|e| e.to_string())?,
        win.outer_size().map_err(|e| e.to_string())?,
        win.scale_factor().map_err(|e| e.to_string())?,
    );
    let mut x = pos.x;
    let mut y = pos.y;
    if let Ok(Some(monitor)) = win.current_monitor() {
        let area = monitor.work_area();
        let (snap, margin) = ((SNAP * scale) as i32, (MARGIN * scale) as i32);
        let (left, top) = (area.position.x + margin, area.position.y + margin);
        let right = area.position.x + area.size.width as i32 - size.width as i32 - margin;
        let bottom = area.position.y + area.size.height as i32 - size.height as i32 - margin;
        if (x - left).abs() < snap {
            x = left;
        } else if (x - right).abs() < snap {
            x = right;
        }
        if (y - top).abs() < snap {
            y = top;
        } else if (y - bottom).abs() < snap {
            y = bottom;
        }
        // Never lose it off-screen.
        let clamped = clamp_to_area(x, y, size.width, size.height, area);
        x = clamped.x;
        y = clamped.y;
    }
    if (x, y) != (pos.x, pos.y) {
        win.set_position(PhysicalPosition::new(x, y))
            .map_err(|e| e.to_string())?;
    }
    crate::settings::set(&app, X_KEY, json!(x));
    crate::settings::set(&app, Y_KEY, json!(y));
    Ok(())
}

/// Mouse wheel over the video: grow or shrink around its center, keeping 16:9.
#[tauri::command]
pub fn pip_resize(app: AppHandle, delta: f64) -> Result<(), String> {
    if !delta.is_finite() {
        return Err("invalid delta".into());
    }
    let win = app.get_webview_window(PIP_LABEL).ok_or("no pip window")?;
    let scale = win.scale_factor().map_err(|e| e.to_string())?;
    let old = win.outer_size().map_err(|e| e.to_string())?;
    let pos = win.outer_position().map_err(|e| e.to_string())?;
    let monitor = win.current_monitor().ok().flatten();
    let max_for_screen = monitor
        .as_ref()
        .map(|m| {
            let area = m.work_area();
            let by_w = area.size.width as f64 / scale;
            let by_h = (area.size.height as f64 / scale) * 16.0 / 9.0;
            by_w.min(by_h)
        })
        .unwrap_or(MAX_WIDTH);
    let upper = MAX_WIDTH.min(max_for_screen).max(MIN_WIDTH);
    let w = (old.width as f64 / scale + delta).clamp(MIN_WIDTH, upper);
    let new = PhysicalSize::new(
        (w * scale).round() as u32,
        (w * 9.0 / 16.0 * scale).round() as u32,
    );
    win.set_size(new).map_err(|e| e.to_string())?;
    let dx = (new.width as i32 - old.width as i32) / 2;
    let dy = (new.height as i32 - old.height as i32) / 2;
    let target = if let Some(m) = monitor {
        clamp_to_area(pos.x - dx, pos.y - dy, new.width, new.height, m.work_area())
    } else {
        PhysicalPosition::new(pos.x - dx, pos.y - dy)
    };
    win.set_position(target).map_err(|e| e.to_string())?;
    crate::settings::set(&app, WIDTH_KEY, json!(w.round()));
    Ok(())
}
