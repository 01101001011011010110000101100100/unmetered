//! Commands the main window may call. Error text is shown to the user, so it
//! says what happened and never includes file contents.

use crate::{
    AppState,
    settings::{Settings, Theme},
};
use serde::{Deserialize, Serialize};
use std::{io, sync::PoisonError};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use unmetered_desktop_core::{
    hardware::Hardware,
    microphone::{self, Device},
    open::{open_outside, open_text},
};
use unmetered_transcribe_core::models::{Item, Snapshot, Tier, recommend};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    version: String,
    settings_reset: bool,
    /// Why dictation could not be turned on at the start.
    dictation_problem: Option<String>,
}

#[tauri::command]
pub fn app_info(app: AppHandle, state: State<'_, AppState>) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        settings_reset: state.settings_reset,
        dictation_problem: state
            .dictation_problem
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone(),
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

#[tauri::command(async)]
pub fn get_microphones() -> Vec<Device> {
    #[cfg(debug_assertions)]
    if std::env::var_os("UNMETERED_TEST_MIC").is_some() {
        return vec![Device {
            id: "test".into(),
            name: "Test microphone".into(),
        }];
    }
    microphone::list()
}

/// Used by the next recording or dictation. `None` follows Windows.
#[tauri::command(async)]
pub fn set_microphone(state: State<'_, AppState>, id: Option<String>) -> Result<Settings, String> {
    save(&state, |s| s.microphone = id)
}

pub fn save(state: &AppState, change: impl FnOnce(&mut Settings)) -> Result<Settings, String> {
    state.settings.update(change).map_err(|e| {
        log::error!("saving settings failed: {:?}", e.kind());
        "Your change could not be saved. Check that the disk is not full.".to_owned()
    })
}

#[tauri::command]
pub fn open_logs(state: State<'_, AppState>) -> Result<(), String> {
    std::fs::create_dir_all(&state.logs_dir)
        .and_then(|()| open_outside(&state.logs_dir))
        .map_err(|e| {
            log::error!("opening the logs folder failed: {:?}", e.kind());
            "The logs folder could not be opened.".to_owned()
        })
}

/// A text that is installed with the app.
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Document {
    Privacy,
    Licences,
}

#[tauri::command]
pub fn open_document(app: AppHandle, document: Document) -> Result<(), String> {
    let name = match document {
        Document::Privacy => "Privacy.txt",
        Document::Licences => "Licences.txt",
    };
    let opened = match app.path().resource_dir() {
        Ok(dir) => open_text(&dir.join(name)),
        Err(_) => Err(io::ErrorKind::NotFound.into()),
    };
    opened.map_err(|e| {
        log::error!("opening {name} failed: {:?}", e.kind());
        if e.kind() == io::ErrorKind::NotFound {
            "This text is missing. Install the app again.".to_owned()
        } else {
            "The text could not be opened.".to_owned()
        }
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
pub fn download_model(state: State<'_, AppState>, item: Item) -> Result<Snapshot, String> {
    state.models.start_download(item)?;
    Ok(state.models.snapshot())
}

#[tauri::command(async)]
pub fn cancel_download(state: State<'_, AppState>) -> Snapshot {
    state.models.cancel_download();
    state.models.snapshot()
}

#[tauri::command(async)]
pub fn delete_model(state: State<'_, AppState>, item: Item) -> Result<Snapshot, String> {
    state.models.delete(item)?;
    Ok(state.models.snapshot())
}
