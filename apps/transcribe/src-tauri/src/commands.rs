//! Commands the main window may call. Error text is shown to the user, so it
//! says what happened and never includes file contents.

use crate::{
    AppState,
    settings::{Settings, Theme},
};
use serde::Serialize;
use std::{io, path::Path, process::Command};
use tauri::{AppHandle, State, WebviewWindow};
use unmetered_desktop_core::hardware::Hardware;
use unmetered_transcribe_core::models::{Snapshot, Tier, recommend};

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
    let saved = save(&state, |s| s.theme = theme)?;
    if let Err(e) = window.set_theme(theme.native()) {
        log::warn!("applying the window theme failed: {e}");
    }
    Ok(saved)
}

/// How files added from now on are transcribed.
#[tauri::command(async)]
pub fn set_options(
    state: State<'_, AppState>,
    tier: Option<Tier>,
    language: Option<String>,
    gpu: bool,
) -> Result<Settings, String> {
    save(&state, |s| {
        s.tier = tier;
        s.language = language;
        s.gpu = gpu;
    })
}

fn save(state: &AppState, change: impl FnOnce(&mut Settings)) -> Result<Settings, String> {
    state.settings.update(change).map_err(|e| {
        log::error!("saving settings failed: {:?}", e.kind());
        "Your change could not be saved. Check that the disk is not full.".to_owned()
    })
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

#[derive(Serialize)]
pub struct HardwareInfo {
    #[serde(flatten)]
    hardware: Hardware,
    recommended: Tier,
}

// The commands below touch drivers or the disk, so they run off the main
// thread to keep the window responsive.

#[tauri::command(async)]
pub fn get_hardware(state: State<'_, AppState>) -> HardwareInfo {
    let hardware = state.hardware().clone();
    HardwareInfo {
        recommended: recommend(&hardware),
        hardware,
    }
}

#[tauri::command(async)]
pub fn get_models(state: State<'_, AppState>) -> Snapshot {
    state.models.snapshot()
}

#[tauri::command(async)]
pub fn download_model(state: State<'_, AppState>, tier: Tier) -> Result<Snapshot, String> {
    state.models.start_download(tier)?;
    Ok(state.models.snapshot())
}

#[tauri::command(async)]
pub fn cancel_download(state: State<'_, AppState>) -> Snapshot {
    state.models.cancel_download();
    state.models.snapshot()
}

#[tauri::command(async)]
pub fn delete_model(state: State<'_, AppState>, tier: Tier) -> Result<Snapshot, String> {
    state.models.delete(tier)?;
    Ok(state.models.snapshot())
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
