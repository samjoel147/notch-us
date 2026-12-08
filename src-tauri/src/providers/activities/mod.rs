//! Live activities: short-lived alerts and ongoing activities, pushed by any
//! local app through the HTTP API (`api.rs`) or by the system watchers
//! (volume, battery, Bluetooth headphones) and other providers (Windows
//! notifications, Ask Claude).
//!
//! An activity with an expiry is an *alert*: it takes over the island until it
//! runs out (the volume level, "headphones connected"…). One without an expiry
//! stays until it is removed (a download, a build…).

mod api;
mod battery;
mod bluetooth;
mod brightness;
mod keyboard;
mod network;
pub mod privacy;
mod volume;

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::Manager;

use serde::Serialize;
use serde_json::Value;
use tauri::AppHandle;

use super::{Provider, now_ms};
use crate::hub::Hub;

pub const ID: &str = "activities";

pub const GREEN: &str = "#30D158";
pub const ORANGE: &str = "#FF9F0A";
pub const RED: &str = "#FF453A";
pub const BLUE: &str = "#0A84FF";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Style {
    /// Icon + title (+ subtitle and progress when expanded).
    #[default]
    Standard,
    /// Icon + level bar in the compact island (volume…).
    Level,
}

#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub id: String,
    pub title: String,
    pub subtitle: Option<String>,
    /// Small label above the title, e.g. the app that sent a notification.
    pub caption: Option<String>,
    /// Icon name (see `src/modules/activities/glyphs.ts`) or a single character.
    pub icon: Option<String>,
    /// Picture shown instead of the icon (app logo), as a data URL.
    pub image: Option<String>,
    /// Accent color, `#RRGGBB`.
    pub color: Option<String>,
    /// 0..1
    pub progress: Option<f64>,
    /// Unix ms. `None` keeps the activity until it is removed.
    pub expires_at: Option<u64>,
    /// Higher wins. The system volume uses 100; API activities are clamped to 0..99.
    pub priority: i32,
    /// Opened when the activity is clicked (http(s) link, or an app for notifications).
    pub action: Option<String>,
    pub style: Style,
    /// Briefly expands the island when it first arrives.
    pub expand: bool,
    /// "api", "volume", "battery", "bluetooth", "notification", "ask"…
    pub source: String,
    pub updated_at: u64,
    /// Caller supplied an explicit duration (e.g. HTTP API `duration`), which must
    /// not be overwritten by `activities.alert.duration`.
    #[serde(skip)]
    pub fixed_duration: bool,
}

impl Activity {
    pub fn alert(id: impl Into<String>, source: &str, duration: Duration) -> Self {
        Self {
            id: id.into(),
            source: source.to_string(),
            expires_at: Some(now_ms() + duration.as_millis() as u64),
            priority: 50,
            ..Default::default()
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct ActivitiesState {
    /// Highest priority first.
    items: Vec<Activity>,
    /// Port of the local API, when it is listening.
    api_port: Option<u16>,
    /// False on desktops: the battery alerts setting is hidden.
    has_battery: bool,
    /// Privacy Sentinel state: active mic/camera and mute state.
    privacy: privacy::PrivacyState,
}

struct Inner {
    hub: Arc<Hub>,
    items: Mutex<HashMap<String, Activity>>,
    api_port: Mutex<Option<u16>>,
    privacy: Mutex<privacy::PrivacyState>,
}

/// Handle to the shared activity list, usable from any provider.
#[derive(Clone)]
pub struct Activities(Arc<Inner>);

static HANDLE: OnceLock<Activities> = OnceLock::new();

/// The running activity list (`None` before the provider started).
pub fn handle() -> Option<Activities> {
    HANDLE.get().cloned()
}

impl Activities {
    pub fn app(&self) -> &AppHandle {
        self.0.hub.app()
    }

    pub fn hub(&self) -> &Arc<Hub> {
        &self.0.hub
    }

    /// Adds or replaces an activity (same id = update).
    pub fn upsert(&self, mut activity: Activity) {
        let now = now_ms();
        activity.updated_at = now;
        let duration_secs = self
            .0
            .hub
            .app()
            .try_state::<crate::settings::Settings>()
            .and_then(|s| s.get("activities.alert.duration"))
            .and_then(|v| v.as_f64());
        apply_alert_duration(&mut activity, now, duration_secs);
        let is_new;
        let has_expiry = activity.expires_at.is_some();
        let source = activity.source.clone();
        let id = activity.id.clone();
        let priority = activity.priority;
        {
            let mut items = self.0.items.lock().unwrap_or_else(|e| e.into_inner());
            is_new = !items.contains_key(&activity.id);
            if is_new
                && items.len() >= 64
                && let Some(oldest_id) = items
                    .values()
                    .min_by_key(|a| (a.priority, a.updated_at))
                    .map(|a| a.id.clone())
            {
                items.remove(&oldest_id);
            }
            items.insert(activity.id.clone(), activity);
        }
        self.publish();

        if should_play_chime_for_new_alert(is_new, has_expiry, &source)
            && alert_source_enabled(self.app(), &source, &id, priority)
        {
            crate::sound::play_alert_chime(self.app());
        }
    }

    pub fn remove(&self, id: &str) -> bool {
        let removed = self.0.items.lock().unwrap().remove(id).is_some();
        if removed {
            self.publish();
        }
        removed
    }

    /// Activities except the ones from `hidden_source` (private notifications).
    pub fn snapshot_without(&self, hidden_source: &str) -> Vec<Activity> {
        sorted(&self.0.items.lock().unwrap())
            .into_iter()
            .filter(|a| a.source != hidden_source)
            .collect()
    }

    fn get(&self, id: &str) -> Option<Activity> {
        self.0.items.lock().unwrap().get(id).cloned()
    }

    fn set_api_port(&self, port: Option<u16>) {
        *self.0.api_port.lock().unwrap() = port;
        self.publish();
    }

    pub fn update_privacy(&self, state: privacy::PrivacyState) {
        let mut priv_lock = self.0.privacy.lock().unwrap();
        if *priv_lock == state {
            return;
        }
        *priv_lock = state;
        drop(priv_lock);
        self.publish();
    }

    pub fn update_privacy_mute(&self, muted: bool) {
        let mut priv_lock = self.0.privacy.lock().unwrap();
        if priv_lock.mic_muted == muted {
            return;
        }
        priv_lock.mic_muted = muted;
        drop(priv_lock);
        self.publish();
    }

    fn publish(&self) {
        let state = ActivitiesState {
            items: sorted(&self.0.items.lock().unwrap()),
            api_port: *self.0.api_port.lock().unwrap(),
            has_battery: battery::present(),
            privacy: self.0.privacy.lock().unwrap().clone(),
        };
        self.0.hub.publish(ID, &state);
    }

    /// Drops expired alerts.
    fn expire(&self) {
        let now = now_ms();
        let removed = {
            let mut items = self.0.items.lock().unwrap();
            let before = items.len();
            items.retain(|_, a| a.expires_at.is_none_or(|t| t > now));
            items.len() != before
        };
        if removed {
            self.publish();
        }
    }
}

fn apply_alert_duration(activity: &mut Activity, now: u64, duration_secs: Option<f64>) {
    if activity.expires_at.is_some()
        && !activity.fixed_duration
        && !matches!(activity.source.as_str(), "volume" | "brightness")
        && let Some(secs) = duration_secs.filter(|s| s.is_finite())
    {
        let ms = (secs.clamp(1.0, 10.0) * 1000.0).round() as u64;
        activity.expires_at = Some(now + ms);
    }
}

fn should_play_chime_for_new_alert(is_new: bool, has_expiry: bool, source: &str) -> bool {
    is_new && has_expiry && !matches!(source, "volume" | "brightness")
}

fn sorted(items: &HashMap<String, Activity>) -> Vec<Activity> {
    let mut list: Vec<Activity> = items.values().cloned().collect();
    list.sort_by(|a, b| {
        b.priority
            .cmp(&a.priority)
            .then(b.updated_at.cmp(&a.updated_at))
            .then(a.id.cmp(&b.id))
    });
    list
}

fn setting_bool(settings: &crate::settings::Settings, key: &str, default: bool) -> bool {
    settings
        .get(key)
        .and_then(|v| v.as_bool())
        .unwrap_or(default)
}

fn alert_source_enabled(app: &AppHandle, source: &str, id: &str, priority: i32) -> bool {
    let Some(settings) = app.try_state::<crate::settings::Settings>() else {
        return true;
    };
    if !setting_bool(&settings, "module.activities.enabled", true) {
        return false;
    }
    match source {
        "notification" => {
            setting_bool(&settings, "module.notifications.enabled", true)
                && !setting_bool(&settings, "module.notifications.doNotDisturb", false)
        }
        "ask" => setting_bool(&settings, "module.ask.enabled", true),
        "monitor" | "resource" => {
            setting_bool(&settings, "module.monitor.enabled", true)
                && setting_bool(&settings, "activities.alert.resource", true)
        }
        "ai-agents" | "claude" | "codex" | "antigravity" => {
            setting_bool(&settings, "module.ai-agents.enabled", true)
                && setting_bool(&settings, "agents.completionAlert", true)
        }
        "keyboard" => {
            if id.contains("caps") {
                setting_bool(&settings, "activities.alert.capsLock", true)
            } else if id.contains("num") {
                setting_bool(&settings, "activities.alert.numLock", true)
            } else {
                true
            }
        }
        "battery" => {
            if id.contains("power_saver") {
                setting_bool(&settings, "activities.alert.powerSaver", true)
            } else if priority >= 80 || id.contains("battery.low") {
                setting_bool(&settings, "activities.alert.lowBattery", true)
            } else {
                setting_bool(&settings, "activities.alert.charging", true)
            }
        }
        "volume" => setting_bool(&settings, "activities.alert.volume", true),
        "brightness" => setting_bool(&settings, "activities.alert.brightness", true),
        "network" => setting_bool(&settings, "activities.alert.wifi", true),
        "airplane" => setting_bool(&settings, "activities.alert.airplane", true),
        "bluetooth" => setting_bool(&settings, "activities.alert.bluetooth", true),
        "privacy" => setting_bool(&settings, "activities.alert.privacy", true),
        _ => setting_bool(&settings, "activities.api", true),
    }
}

#[derive(Default)]
pub struct ActivitiesProvider;

impl Provider for ActivitiesProvider {
    fn id(&self) -> &'static str {
        ID
    }

    fn start(self: Arc<Self>, hub: Arc<Hub>) {
        let activities = Activities(Arc::new(Inner {
            hub,
            items: Mutex::default(),
            api_port: Mutex::default(),
            privacy: Mutex::default(),
        }));
        let _ = HANDLE.set(activities.clone());
        activities.publish();

        let expiry = activities.clone();
        std::thread::spawn(move || {
            loop {
                std::thread::sleep(Duration::from_millis(200));
                expiry.expire();
            }
        });

        let server = activities.clone();
        std::thread::spawn(move || api::serve(server));

        let watcher = activities.clone();
        std::thread::spawn(move || volume::watch(watcher));
        let watcher = activities.clone();
        std::thread::spawn(move || brightness::watch(watcher));
        let watcher = activities.clone();
        std::thread::spawn(move || battery::watch(watcher));
        let watcher = activities.clone();
        std::thread::spawn(move || privacy::watch(watcher));
        let watcher = activities.clone();
        std::thread::spawn(move || keyboard::watch(watcher));
        let watcher = activities.clone();
        std::thread::spawn(move || network::watch(watcher));
        std::thread::spawn(move || bluetooth::watch(activities));
    }

    fn action(&self, action: &str, payload: Value) -> Result<Value, String> {
        let activities = handle().ok_or("activities not started")?;
        let id = payload.as_str().unwrap_or_default();
        match action {
            "remove" => {
                activities.remove(id);
            }
            // Click on an activity: open its link or app.
            "open" => {
                if let Some(target) = activities.get(id).and_then(|a| a.action) {
                    crate::settings::open_url(&target);
                }
            }
            "toggleMic" => {
                privacy::toggle_mic_mute();
            }
            "setMicMute" => {
                let muted = payload.as_bool().unwrap_or(false);
                privacy::set_mic_mute(muted);
            }
            _ => return Err(format!("{ID}: unknown action '{action}'")),
        }
        Ok(Value::Null)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn alert_duration_applies_to_high_priority_internal_but_preserves_fixed_api_duration() {
        let now = 1_000_000;
        let mut high = Activity::alert("system.caps_lock.on", "keyboard", Duration::from_millis(1400));
        high.priority = 85;
        apply_alert_duration(&mut high, now, Some(5.5));
        assert_eq!(high.expires_at, Some(now + 5500));

        let mut custom = Activity::alert("api-job", "api", Duration::from_secs(120));
        custom.expires_at = Some(now + 120_000);
        custom.fixed_duration = true;
        apply_alert_duration(&mut custom, now, Some(3.0));
        assert_eq!(custom.expires_at, Some(now + 120_000));

        let mut vol = Activity::alert("system.volume", "volume", Duration::from_millis(1600));
        vol.expires_at = Some(now + 1600);
        apply_alert_duration(&mut vol, now, Some(6.0));
        assert_eq!(vol.expires_at, Some(now + 1600));
    }

    #[test]
    fn chime_triggers_only_for_new_timed_non_osd_alerts() {
        assert!(should_play_chime_for_new_alert(true, true, "notification"));
        assert!(should_play_chime_for_new_alert(true, true, "battery"));
        assert!(!should_play_chime_for_new_alert(false, true, "notification"));
        assert!(!should_play_chime_for_new_alert(true, false, "api"));
        assert!(!should_play_chime_for_new_alert(true, true, "volume"));
        assert!(!should_play_chime_for_new_alert(true, true, "brightness"));
    }
}
