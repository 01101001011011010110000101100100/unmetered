//! Commands the main window may call. Error text is shown to the user, so it
//! says what happened and never includes file contents.

use crate::{
    AppState,
    settings::{Settings, Theme},
};
use serde::Serialize;
use std::{io, path::Path, process::Command};
use tauri::{AppHandle, State, WebviewWindow};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    version: String,
    settings_reset: bool,
}

#[tauri::command]
pub fn app_info(app: AppHandle, state: State<'_, AppState>) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        settings_reset: state.settings_reset,
    }
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Settings {
    state.settings.get()
}

#[tauri::command]
pub fn set_theme(
    window: WebviewWindow,
    state: State<'_, AppState>,
    theme: Theme,
) -> Result<Settings, String> {
    let saved = state.settings.update(|s| s.theme = theme).map_err(|e| {
        log::error!("saving settings failed: {:?}", e.kind());
        "Your change could not be saved. Check that the disk is not full.".to_owned()
    })?;
    if let Err(e) = window.set_theme(theme.native()) {
        log::warn!("applying the window theme failed: {e}");
    }
    Ok(saved)
}

#[tauri::command]
pub fn open_logs(state: State<'_, AppState>) -> Result<(), String> {
    std::fs::create_dir_all(&state.logs_dir)
        .and_then(|()| open_folder(&state.logs_dir))
        .map_err(|e| {
            log::error!("opening the logs folder failed: {:?}", e.kind());
            "The logs folder could not be opened.".to_owned()
        })
}

fn open_folder(path: &Path) -> io::Result<()> {
    let program = if cfg!(windows) {
        "explorer"
    } else if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    Command::new(program).arg(path).spawn().map(|_| ())
}
