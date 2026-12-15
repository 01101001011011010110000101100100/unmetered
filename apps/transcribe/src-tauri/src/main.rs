// No console window in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod settings;

use settings::Settings;
use std::{error::Error, path::PathBuf};
use tauri::{App, AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use unmetered_desktop_core::{
    logging::FileLog,
    store::{Loaded, Store},
};

pub struct AppState {
    settings: Store<Settings>,
    logs_dir: PathBuf,
    /// True when unreadable settings were set aside during this start.
    settings_reset: bool,
}

fn main() {
    tauri::Builder::default()
        // First, so a second launch only brings the open window forward.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_main(app)
        }))
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::get_settings,
            commands::set_theme,
            commands::open_logs,
        ])
        .setup(setup)
        .run(tauri::generate_context!())
        .expect("failed to start Unmetered Transcribe");
}

fn setup(app: &mut App) -> Result<(), Box<dyn Error>> {
    let (config_dir, logs_dir) = data_dirs(app.handle())?;
    // The app stays usable without a log, for example on a full disk.
    if let Ok(log) = FileLog::open(&logs_dir, "transcribe") {
        let _ = log.install();
    }
    log::info!("started version {}", app.package_info().version);

    let (settings, loaded) = Store::<Settings>::open(config_dir.join("settings.json"))?;
    let settings_reset = matches!(loaded, Loaded::Recovered(_));
    if settings_reset {
        log::warn!("settings were unreadable; kept a backup and used defaults");
    }
    let theme = settings.get().theme;
    // Before the window exists, so its first command finds the state.
    app.manage(AppState {
        settings,
        logs_dir,
        settings_reset,
    });

    let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
        .title("Unmetered Transcribe")
        .inner_size(960.0, 680.0)
        .min_inner_size(480.0, 420.0)
        .center()
        // The native theme also drives prefers-color-scheme, so the first
        // paint already has the right colors.
        .theme(theme.native());
    #[cfg(debug_assertions)]
    let window = allow_test_debugging(window);
    window.build()?;
    Ok(())
}

/// Lets the end-to-end tests attach to the window. Not in release builds.
#[cfg(debug_assertions)]
fn allow_test_debugging<'a>(
    window: WebviewWindowBuilder<'a, tauri::Wry, App>,
) -> WebviewWindowBuilder<'a, tauri::Wry, App> {
    let port = std::env::var("UNMETERED_TEST_DEBUG_PORT")
        .ok()
        .and_then(|p| p.parse::<u16>().ok());
    match port {
        // Setting arguments replaces the defaults, so repeat them.
        Some(port) => window.additional_browser_args(&format!(
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={port}"
        )),
        None => window,
    }
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Folders for settings and logs. Debug builds accept an override so that
/// tests never touch real user data; release builds ignore it.
fn data_dirs(app: &AppHandle) -> tauri::Result<(PathBuf, PathBuf)> {
    #[cfg(debug_assertions)]
    if let Some(dir) = std::env::var_os("UNMETERED_TEST_DATA_DIR") {
        let dir = PathBuf::from(dir);
        return Ok((dir.clone(), dir.join("logs")));
    }
    Ok((app.path().app_config_dir()?, app.path().app_log_dir()?))
}
