mod autostart;
mod dialog;
mod display;
mod file_drop;
mod glass;
mod hub;
mod i18n;
mod memory;
mod pip;
mod plugins;
mod portable;
pub mod providers;
mod screen;
mod settings;
mod sound;
mod store;
mod tray;
mod updater;
mod window;

use std::sync::Arc;

use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::ShortcutState;

use hub::Hub;
use providers::Providers;

pub use providers::claude::statusline::BRIDGE_FLAG as STATUSLINE_BRIDGE_FLAG;
pub use providers::claude::statusline::run_bridge as run_statusline_bridge;

pub fn run() {
    tauri::Builder::default()
        // Must be registered first. Launching the app again opens settings.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            let _ = settings::open(app);
        }))
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    // See `providers/shortcuts.rs`.
                    if event.state() == ShortcutState::Pressed
                        && let Some(target) = providers::shortcuts::event_for(shortcut)
                    {
                        match target {
                            providers::shortcuts::ShortcutTarget::Event(event) => {
                                if event == "island://toggle-mute" {
                                    providers::activities::privacy::toggle_mic_mute();
                                } else {
                                    open_page(app, event)
                                }
                            }
                            providers::shortcuts::ShortcutTarget::Module(id) => {
                                open_module(app, &id)
                            }
                            providers::shortcuts::ShortcutTarget::Plugin { plugin, shortcut } => {
                                let _ = app.emit(
                                    "plugin://shortcut",
                                    serde_json::json!({ "plugin": plugin, "shortcut": shortcut }),
                                );
                            }
                        }
                    }
                })
                .build(),
        )
        .manage(window::HitState::default())
        .manage(window::DragState::default())
        .manage(i18n::Locale::default())
        // Plugins' files, for their sandboxed iframes (see `plugins/protocol.rs`).
        .register_asynchronous_uri_scheme_protocol(
            plugins::protocol::SCHEME,
            plugins::protocol::handle,
        )
        .setup(|app| {
            let handle = app.handle().clone();
            let settings = settings::Settings::load(&handle);
            let hub = Arc::new(Hub::new(handle.clone()));
            let providers = providers::registry();
            for provider in &providers {
                if settings
                    .get(&format!("module.{}.enabled", provider.enabled_key()))
                    .and_then(|v| v.as_bool())
                    == Some(false)
                {
                    provider.set_enabled(false);
                }
            }
            app.manage(settings);
            app.manage(plugins::Plugins::load(&handle));
            app.manage(hub.clone());
            app.manage(Providers(providers.clone()));
            for provider in &providers {
                provider.clone().start(hub.clone());
            }

            if let Some(win) = app.get_webview_window(window::ISLAND_LABEL) {
                window::make_overlay(&win);
                display::place(&win)?;
                win.set_ignore_cursor_events(true)?;
                win.show()?;
                file_drop::hook(&handle, &win);
                #[cfg(windows)]
                plugins::frames::guard(&win);
            }
            memory::sync_island(&handle);
            glass::setup(&handle);
            window::spawn_hit_test(handle.clone());
            display::spawn_placement(handle.clone());

            tray::setup(&handle)?;
            // Run first-run autostart setup and initial Store StartupTask sync off the main UI thread.
            let autostart_handle = handle.clone();
            std::thread::spawn(move || {
                tray::enable_autostart_on_first_run(&autostart_handle);
                let on = autostart::is_enabled(&autostart_handle);
                tray::sync_autostart(&autostart_handle, on);
            });
            updater::spawn(handle.clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            providers::get_snapshot,
            providers::provider_action,
            window::set_hit_rects,
            glass::set_glass_shapes,
            glass::set_glass_level,
            glass::glass_supported,
            window::set_dragging,
            window::is_fullscreen_active,
            window::focus_island,
            window::restore_focus,
            display::list_monitors,
            settings::get_settings,
            settings::set_setting,
            settings::open_settings,
            settings::get_autostart,
            settings::set_autostart,
            settings::open_repo,
            settings::open_external,
            updater::check_update,
            updater::install_update,
            i18n::set_locale,
            pip::open_pip,
            pip::close_pip,
            pip::is_pip_open,
            pip::pip_snap,
            pip::pip_resize,
            plugins::plugins_list,
            plugins::plugin_sources,
            plugins::plugin_source_add,
            plugins::plugin_source_remove,
            plugins::plugin_catalog,
            plugins::plugin_install,
            plugins::plugin_uninstall,
            plugins::plugin_load_dev,
            plugins::plugin_pick_dev_folder,
            plugins::plugins_reload,
            plugins::api::plugin_fetch,
            plugins::api::plugin_storage,
            plugins::api::plugin_read_file,
            plugins::api::plugin_clipboard,
            plugins::api::plugin_open_url,
            plugins::api::plugin_can_read_provider,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                providers::on_exit(app);
            }
        });
}

fn is_island_hidden(app: &AppHandle) -> bool {
    if tray::is_hidden(app) {
        return true;
    }
    let hide_in_fullscreen = app
        .try_state::<settings::Settings>()
        .and_then(|s| s.get("island.hideInFullscreen"))
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    hide_in_fullscreen && window::is_fullscreen_active(app.clone())
}

fn is_module_enabled(app: &AppHandle, id: &str) -> bool {
    if let Some(plugin_id) = id
        .strip_prefix("plugin:")
        .and_then(|rest| rest.split_once(':'))
        .map(|(p, _)| p)
        && plugins::is_disabled(app, plugin_id)
    {
        return false;
    }
    app.try_state::<settings::Settings>()
        .and_then(|s| s.get(&format!("module.{id}.enabled")))
        .and_then(|v| v.as_bool())
        != Some(false)
}

/// Brings the island forward on a page that takes the keyboard (`event` tells which).
fn open_page(app: &AppHandle, event: &str) {
    let target_module = match event {
        "island://ask" => Some("ask"),
        "island://find" => Some("find"),
        _ => None,
    };
    if let Some(id) = target_module
        && !is_module_enabled(app, id)
    {
        return;
    }
    if is_island_hidden(app) {
        return;
    }
    if let Some(win) = app.get_webview_window(window::ISLAND_LABEL) {
        window::allow_activation();
        let _ = win.set_focus();
    }
    let _ = app.emit(event, ());
}

fn open_module(app: &AppHandle, id: &str) {
    if !is_module_enabled(app, id) || is_island_hidden(app) {
        return;
    }
    if let Some(win) = app.get_webview_window(window::ISLAND_LABEL) {
        window::allow_activation();
        let _ = win.set_focus();
    }
    let _ = app.emit("island://open-module", id);
}
