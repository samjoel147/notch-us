//! Windows: a plugin frame may only navigate within the `plugin://` protocol.
//!
//! The CSP blocks every request a plugin page could make except one: the page
//! navigating itself (`location = "https://…?data"`), which would carry data
//! out in the URL. WebView2 reports each child frame as it's created; frames
//! named [`FRAME_NAME`] (set by `PluginFrame.tsx`) get every navigation
//! checked, and anything outside the protocol is cancelled.

use std::sync::{Arc, Mutex};

use tauri::WebviewWindow;
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2_4, ICoreWebView2Frame2};
use webview2_com::{FrameCreatedEventHandler, FrameNavigationStartingEventHandler, take_pwstr};
use windows::core::{Interface, PWSTR};

/// The `name` of every plugin iframe.
pub const FRAME_NAME: &str = "island-plugin";

const ALLOWED: &str = "http://plugin.localhost/";

pub fn guard(win: &WebviewWindow) {
    let result = win.with_webview(|webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else {
            return;
        };
        let Ok(core) = core.cast::<ICoreWebView2_4>() else {
            log::warn!("plugins: WebView2 too old to guard plugin frames");
            return;
        };
        let on_frame = FrameCreatedEventHandler::create(Box::new(|_, args| {
            let Some(args) = args else { return Ok(()) };
            let frame = args.Frame()?;
            let mut name = PWSTR::null();
            frame.Name(&mut name)?;
            if take_pwstr(name) != FRAME_NAME {
                return Ok(());
            }
            let frame: ICoreWebView2Frame2 = frame.cast()?;
            let expected_prefix = Arc::new(Mutex::new(None::<String>));
            let on_navigate = FrameNavigationStartingEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut uri = PWSTR::null();
                args.Uri(&mut uri)?;
                let uri = take_pwstr(uri);
                let mut guard = expected_prefix.lock().unwrap_or_else(|e| e.into_inner());
                if !allowed_for(&uri, &mut guard) {
                    log::warn!("plugins: blocked a plugin frame navigating to {uri}");
                    args.SetCancel(true)?;
                }
                Ok(())
            }));
            let mut token = 0;
            frame.add_NavigationStarting(&on_navigate, &mut token)?;
            Ok(())
        }));
        let mut token = 0;
        if let Err(e) = core.add_FrameCreated(&on_frame, &mut token) {
            log::warn!("plugins: can't guard plugin frames: {e}");
        }
    });
    if let Err(e) = result {
        log::warn!("plugins: can't guard plugin frames: {e}");
    }
}

fn allowed_for(uri: &str, expected_prefix: &mut Option<String>) -> bool {
    if uri == "about:blank" {
        return true;
    }
    let Some(rest) = uri.strip_prefix(ALLOWED) else {
        return false;
    };
    let Some((plugin_id, path_rest)) = rest.split_once('/') else {
        return false;
    };
    if super::manifest::check_plugin_id(plugin_id).is_err() {
        return false;
    }
    let path_only = path_rest.split(['?', '#']).next().unwrap_or(path_rest);
    if path_only.split('/').any(|s| s == "..") {
        return false;
    }
    let prefix = format!("{ALLOWED}{plugin_id}/");
    match expected_prefix {
        Some(expected) => prefix == *expected,
        None => {
            *expected_prefix = Some(prefix);
            true
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_frames_on_their_own_plugin() {
        let mut locked = None;
        assert!(allowed_for("about:blank", &mut locked));
        assert!(locked.is_none());
        assert!(allowed_for(
            "http://plugin.localhost/counter/panel.html",
            &mut locked
        ));
        assert!(allowed_for(
            "http://plugin.localhost/counter/other.html?v=2",
            &mut locked
        ));
        assert!(allowed_for("about:blank", &mut locked));
        assert!(!allowed_for(
            "http://plugin.localhost/water/panel.html",
            &mut locked
        ));
        assert!(!allowed_for(
            "http://plugin.localhost/counter-2/panel.html",
            &mut locked
        ));
        assert!(!allowed_for(
            "http://plugin.localhost/__sdk/1.js",
            &mut locked
        ));
        assert!(!allowed_for(
            "http://plugin.localhost/counter/../water/panel.html",
            &mut locked
        ));
        assert!(!allowed_for(
            "https://evil.example/?data=secret",
            &mut locked
        ));
        assert!(!allowed_for(
            "http://plugin.localhost.evil.example/",
            &mut locked
        ));
        assert!(!allowed_for("http://tauri.localhost/", &mut locked));
    }
}
