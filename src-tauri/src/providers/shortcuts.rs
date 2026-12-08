//! Configurable global shortcuts for built-in modules and installed plugins.
//!
//! Built-in Ask and Find actions retain their defaults. Other module shortcuts
//! are opt-in settings stored under `shortcut.module.<module-id>`.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use serde_json::{Map, Value};
use tauri::{Listener, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

use super::Provider;
use crate::hub::Hub;
use crate::settings::{self, Settings};

pub const ID: &str = "shortcuts";

const MODULE_PREFIX: &str = "shortcut.module.";

/// `shortcut.plugin.<plugin>.<shortcut>`: a plugin's own action.
const PLUGIN_PREFIX: &str = "shortcut.plugin.";

struct Action {
    id: &'static str,
    default: &'static str,
    fallback: Option<&'static str>,
}

const BUILTIN_ACTIONS: [Action; 3] = [
    Action {
        id: "ask",
        default: "Ctrl+Alt+Space",
        fallback: Some("Ctrl+Shift+Space"),
    },
    Action {
        id: "find",
        default: "Ctrl+Alt+F",
        fallback: None,
    },
    Action {
        id: "mute",
        default: "Ctrl+Alt+M",
        fallback: None,
    },
];

#[derive(Clone)]
struct RegisteredShortcut {
    id: String,
    keys: String,
    shortcut: Shortcut,
}

static REGISTERED: Mutex<Vec<RegisteredShortcut>> = Mutex::new(Vec::new());

pub enum ShortcutTarget {
    Event(&'static str),
    Module(String),
    /// Sent to the plugin as `onShortcut(shortcut)`.
    Plugin {
        plugin: String,
        shortcut: String,
    },
}

pub fn event_for(shortcut: &Shortcut) -> Option<ShortcutTarget> {
    let registered = REGISTERED.lock().unwrap();
    let id = &registered
        .iter()
        .find(|entry| &entry.shortcut == shortcut)?
        .id;
    match id.as_str() {
        "ask" => Some(ShortcutTarget::Event("island://ask")),
        "find" => Some(ShortcutTarget::Event("island://find")),
        "mute" => Some(ShortcutTarget::Event("island://toggle-mute")),
        _ => {
            if let Some((plugin, shortcut)) =
                id.strip_prefix("plugin:").and_then(|p| p.split_once(':'))
            {
                return Some(ShortcutTarget::Plugin {
                    plugin: plugin.to_string(),
                    shortcut: shortcut.to_string(),
                });
            }
            id.strip_prefix("module:")
                .map(|module_id| ShortcutTarget::Module(module_id.to_string()))
        }
    }
}

#[derive(Default)]
pub struct ShortcutsProvider {
    tx: Mutex<Option<Sender<()>>>,
    pause_count: AtomicUsize,
}

impl ShortcutsProvider {
    fn wake(&self) {
        if let Some(tx) = self.tx.lock().unwrap().as_ref() {
            let _ = tx.send(());
        }
    }
}

impl Provider for ShortcutsProvider {
    fn id(&self) -> &'static str {
        ID
    }

    fn start(self: Arc<Self>, hub: Arc<Hub>) {
        let (tx, rx) = mpsc::channel();
        let on_settings = tx.clone();
        hub.app().listen(settings::CHANGED_EVENT, move |_| {
            let _ = on_settings.send(());
        });
        let on_plugins = tx.clone();
        hub.app().listen(crate::plugins::CHANGED_EVENT, move |_| {
            let _ = on_plugins.send(());
        });
        let _ = tx.send(());
        *self.tx.lock().unwrap() = Some(tx);

        let this = self.clone();
        std::thread::spawn(move || {
            while rx.recv().is_ok() {
                sync(&hub, this.pause_count.load(Ordering::SeqCst) > 0);
            }
        });
    }

    fn action(&self, action: &str, _payload: Value) -> Result<Value, String> {
        match action {
            "pause" => {
                self.pause_count.fetch_add(1, Ordering::SeqCst);
            }
            "resume" => {
                let _ = self
                    .pause_count
                    .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |n| {
                        Some(n.saturating_sub(1))
                    });
            }
            _ => return Err(format!("shortcuts: unknown action '{action}'")),
        }
        self.wake();
        Ok(Value::Null)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct Status {
    keys: Option<String>,
    taken: Option<String>,
}

struct DesiredShortcut {
    id: String,
    default: Option<String>,
    fallback: Option<String>,
    chosen: Option<String>,
}

fn is_module_enabled_in(get: impl Fn(&str) -> Option<Value>, id: &str) -> bool {
    get(&format!("module.{id}.enabled")).and_then(|v| v.as_bool()) != Some(false)
}

fn is_module_enabled(settings: &Settings, id: &str) -> bool {
    is_module_enabled_in(|key| settings.get(key), id)
}

fn is_shortcut_module_enabled_in(
    get: impl Fn(&str) -> Option<Value>,
    is_plugin_disabled: impl FnOnce(&str) -> bool,
    module_id: &str,
) -> bool {
    if !is_module_enabled_in(get, module_id) {
        return false;
    }
    if let Some(rest) = module_id.strip_prefix("plugin:") {
        let plugin_id = rest.split(':').next().unwrap_or("");
        return !plugin_id.is_empty() && !is_plugin_disabled(plugin_id);
    }
    true
}

fn is_shortcut_module_enabled(
    app: &tauri::AppHandle,
    settings: &Settings,
    module_id: &str,
) -> bool {
    is_shortcut_module_enabled_in(
        |key| settings.get(key),
        |plugin_id| crate::plugins::is_disabled(app, plugin_id),
        module_id,
    )
}

fn builtin_enabled(settings: &Settings, id: &str) -> bool {
    match id {
        "ask" => is_module_enabled(settings, "ask"),
        "find" => is_module_enabled(settings, "find"),
        "mute" => {
            is_module_enabled(settings, "activities")
                && settings
                    .get("activities.alert.privacy")
                    .and_then(|v| v.as_bool())
                    != Some(false)
        }
        _ => true,
    }
}

fn desired_shortcuts(app: &tauri::AppHandle, settings: &Settings) -> Vec<DesiredShortcut> {
    let mut actions = BUILTIN_ACTIONS
        .iter()
        .filter(|action| builtin_enabled(settings, action.id))
        .map(|action| DesiredShortcut {
            id: action.id.to_string(),
            default: Some(action.default.to_string()),
            fallback: action.fallback.map(str::to_string),
            chosen: settings
                .get(&format!("shortcut.{}", action.id))
                .and_then(|value| value.as_str().map(str::to_string)),
        })
        .collect::<Vec<_>>();

    for (key, value) in settings.snapshot() {
        let Some(module_id) = key.strip_prefix(MODULE_PREFIX).filter(|id| !id.is_empty()) else {
            continue;
        };
        if !is_shortcut_module_enabled(app, settings, module_id) {
            continue;
        }
        actions.push(DesiredShortcut {
            id: format!("module:{module_id}"),
            default: None,
            fallback: None,
            chosen: value.as_str().map(str::to_string),
        });
    }

    // Plugins' shortcuts: the manifest suggests a default, the user decides.
    for manifest in app.state::<crate::plugins::Plugins>().manifests() {
        if crate::plugins::is_disabled(app, &manifest.id) {
            continue;
        }
        for shortcut in &manifest.shortcuts {
            actions.push(DesiredShortcut {
                id: format!("plugin:{}:{}", manifest.id, shortcut.id),
                default: shortcut.default.clone(),
                fallback: None,
                chosen: settings
                    .get(&format!("{PLUGIN_PREFIX}{}.{}", manifest.id, shortcut.id))
                    .and_then(|value| value.as_str().map(str::to_string)),
            });
        }
    }
    actions
}

fn sync(hub: &Hub, paused: bool) {
    let app = hub.app();
    let settings = app.state::<Settings>();
    let global = app.global_shortcut();
    let previous = REGISTERED.lock().unwrap().clone();
    let mut registered = Vec::new();
    let mut state = Map::new();

    let desired = desired_shortcuts(app, &settings);
    let candidates_for = |action: &DesiredShortcut| -> Vec<String> {
        if paused {
            return Vec::new();
        }
        let mut c = match &action.chosen {
            Some(keys) => vec![keys.trim().to_string()],
            None => action
                .default
                .clone()
                .into_iter()
                .chain(action.fallback.clone())
                .collect::<Vec<_>>(),
        };
        c.retain(|keys| !keys.trim().is_empty());
        c
    };

    // Unregister removed or changed shortcuts first so swapping two bindings succeeds.
    for entry in &previous {
        let keep = desired.iter().any(|action| {
            action.id == entry.id && candidates_for(action).contains(&entry.keys)
        });
        if !keep {
            let _ = global.unregister(entry.shortcut);
        }
    }

    for action in desired {
        let uses_default = action.chosen.is_none();
        let candidates = candidates_for(&action);

        let mut status = Status::default();
        let existing = previous.iter().find(|entry| entry.id == action.id);
        if let Some(entry) = existing.filter(|entry| candidates.contains(&entry.keys)) {
            status.keys = Some(entry.keys.clone());
            registered.push(entry.clone());
        } else {
            for keys in &candidates {
                match keys
                    .parse::<Shortcut>()
                    .ok()
                    .filter(|shortcut| global.register(*shortcut).is_ok())
                {
                    Some(shortcut) => {
                        status.keys = Some(keys.clone());
                        registered.push(RegisteredShortcut {
                            id: action.id.clone(),
                            keys: keys.clone(),
                            shortcut,
                        });
                        break;
                    }
                    None => {
                        log::warn!("{} shortcut unavailable: {keys}", action.id);
                        status.taken.get_or_insert_with(|| keys.clone());
                    }
                }
            }
        }
        if status.keys.is_some() && uses_default {
            status.taken = None;
        }
        state.insert(action.id, serde_json::to_value(status).unwrap_or_default());
    }
    *REGISTERED.lock().unwrap() = registered;
    if !paused {
        hub.publish(ID, Value::Object(state));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mute_default_does_not_hijack_ctrl_m() {
        let mute = BUILTIN_ACTIONS.iter().find(|a| a.id == "mute").unwrap();
        assert_eq!(mute.default, "Ctrl+Alt+M");
        assert_eq!(mute.fallback, None);
    }

    #[test]
    fn plugin_module_shortcuts_respect_plugin_disabled_and_module_enabled() {
        let disabled_plugin = |plugin_id: &str| plugin_id == "pomodoro";

        // Built-in module defaults to enabled unless explicitly false.
        assert!(is_shortcut_module_enabled_in(|_| None, disabled_plugin, "clipboard"));
        assert!(!is_shortcut_module_enabled_in(
            |key| (key == "module.clipboard.enabled").then_some(Value::Bool(false)),
            disabled_plugin,
            "clipboard",
        ));

        // Plugin module checks extracted plugin ID (`pomodoro` from `plugin:pomodoro:timer`).
        assert!(!is_shortcut_module_enabled_in(
            |_| None,
            disabled_plugin,
            "plugin:pomodoro:timer",
        ));
        assert!(is_shortcut_module_enabled_in(
            |_| None,
            disabled_plugin,
            "plugin:counter:panel",
        ));

        // Enabled plugin still respects `module.<module_id>.enabled = false`.
        assert!(!is_shortcut_module_enabled_in(
            |key| (key == "module.plugin:counter:panel.enabled").then_some(Value::Bool(false)),
            disabled_plugin,
            "plugin:counter:panel",
        ));

        // Empty plugin ID in malformed `plugin:` module ID is rejected.
        assert!(!is_shortcut_module_enabled_in(|_| None, |_| false, "plugin::timer"));
        assert!(!is_shortcut_module_enabled_in(|_| None, |_| false, "plugin:"));
    }
}
