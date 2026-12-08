//! Data providers feeding the island.
//!
//! A provider owns one source of information (media session, Claude Code, …),
//! publishes its state through the [`Hub`] under its `id`, and optionally
//! handles actions coming from the UI (play/pause, etc).
//!
//! To add a new provider:
//!   1. create `providers/<name>.rs` implementing [`Provider`];
//!   2. add it to [`registry`];
//!   3. add a matching frontend module in `src/modules/<name>/`.

pub mod activities;
pub mod antigravity;
pub mod ask;
pub mod calendar;
pub mod claude;
pub mod clipboard;
pub mod codex;
pub mod credentials;
pub mod find;
pub mod github;
pub mod monitor;
pub mod music;
pub mod notifications;
pub mod process;
pub mod shelf;
pub mod shortcuts;

use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;
use tauri::{AppHandle, Manager, State};

use crate::hub::Hub;

pub trait Provider: Send + Sync + 'static {
    /// Unique id; the frontend reads this provider's state with `useProvider(id)`.
    fn id(&self) -> &'static str;

    /// Frontend module id controlling `module.<id>.enabled` for this provider.
    fn enabled_key(&self) -> &'static str {
        provider_module_id(self.id())
    }

    /// Spawn whatever background work the provider needs. Must not block.
    fn start(self: Arc<Self>, hub: Arc<Hub>);

    /// Pause or resume background polling when the user toggles `module.<id>.enabled`.
    fn set_enabled(&self, _enabled: bool) {}

    /// Cleanup hook invoked when the application exits.
    fn on_exit(&self) {}

    /// Handle an action sent from the UI via `provider_action`.
    fn action(&self, action: &str, _payload: Value) -> Result<Value, String> {
        Err(format!("{}: unsupported action '{action}'", self.id()))
    }
}

/// Maps a provider id to the frontend module id used in `module.<id>.enabled`.
pub fn provider_module_id(id: &'static str) -> &'static str {
    match id {
        "calendar" => "clock",
        "antigravity" | "claude" | "codex" => "ai-agents",
        _ => id,
    }
}

pub fn registry() -> Vec<Arc<dyn Provider>> {
    vec![
        // First: the others push alerts into it.
        Arc::new(activities::ActivitiesProvider),
        Arc::new(music::MusicProvider::default()),
        Arc::new(notifications::NotificationsProvider::default()),
        Arc::new(ask::AskProvider::default()),
        Arc::new(find::FindProvider::default()),
        Arc::new(shelf::ShelfProvider::default()),
        Arc::new(clipboard::ClipboardProvider::default()),
        Arc::new(claude::ClaudeProvider::default()),
        Arc::new(codex::CodexProvider),
        Arc::new(antigravity::AntigravityProvider::default()),
        Arc::new(github::GithubProvider::default()),
        Arc::new(monitor::MonitorProvider::default()),
        Arc::new(calendar::CalendarProvider::default()),
        Arc::new(shortcuts::ShortcutsProvider::default()),
    ]
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub struct Providers(pub Vec<Arc<dyn Provider>>);

/// Forward `module.<id>.enabled` toggles to the matching provider(s).
pub fn sync_setting(app: &AppHandle, key: &str, value: &Value) {
    let Some(id) = key
        .strip_prefix("module.")
        .and_then(|rest| rest.strip_suffix(".enabled"))
    else {
        return;
    };
    let Some(enabled) = value.as_bool() else {
        return;
    };
    if let Some(providers) = app.try_state::<Providers>() {
        for provider in providers.0.iter().filter(|p| p.enabled_key() == id) {
            provider.set_enabled(enabled);
        }
    }
}

/// Runs `Provider::on_exit` across all registered providers during app shutdown.
pub fn on_exit(app: &AppHandle) {
    if let Some(providers) = app.try_state::<Providers>() {
        for provider in &providers.0 {
            provider.on_exit();
        }
    }
}

#[tauri::command]
pub fn get_snapshot(hub: State<Arc<Hub>>) -> std::collections::HashMap<String, Value> {
    hub.snapshot()
}

#[tauri::command]
pub async fn provider_action(
    providers: State<'_, Providers>,
    id: String,
    action: String,
    payload: Option<Value>,
) -> Result<Value, String> {
    let provider = providers
        .0
        .iter()
        .find(|p| p.id() == id)
        .cloned()
        .ok_or_else(|| format!("unknown provider '{id}'"))?;
    let payload = payload.unwrap_or(Value::Null);
    tauri::async_runtime::spawn_blocking(move || provider.action(&action, payload))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::provider_module_id;

    #[test]
    fn provider_module_id_maps_aliased_providers() {
        assert_eq!(provider_module_id("calendar"), "clock");
        assert_eq!(provider_module_id("antigravity"), "ai-agents");
        assert_eq!(provider_module_id("claude"), "ai-agents");
        assert_eq!(provider_module_id("codex"), "ai-agents");
        assert_eq!(provider_module_id("music"), "music");
        assert_eq!(provider_module_id("clipboard"), "clipboard");
    }
}
