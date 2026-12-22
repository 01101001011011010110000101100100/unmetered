//! Commands the window may call. Error text is shown to the user, so it says
//! what happened and never includes file contents.

use crate::{
    AppState,
    settings::{Settings, Theme},
};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use unmetered_desktop_core::{hardware::Hardware, open::open_outside};
use unmetered_voice_core::{
    label,
    models::{ModelId, Snapshot},
    mp3,
    speeches::{Choice, Loaded, Options, PieceRow, Speech, title},
    voices::{Origin, VOICES, Voice},
};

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
    let saved = update(&state, |s| s.theme = theme)?;
    if let Err(e) = window.set_theme(theme.native()) {
        log::warn!("applying the window theme failed: {e}");
    }
    Ok(saved)
}

#[tauri::command(async)]
pub fn set_gpu(state: State<'_, AppState>, gpu: bool) -> Result<Settings, String> {
    let saved = update(&state, |s| s.gpu = gpu)?;
    state.speeches.unload();
    Ok(saved)
}

fn update(state: &AppState, change: impl FnOnce(&mut Settings)) -> Result<Settings, String> {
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

#[derive(Serialize)]
pub struct HardwareInfo {
    #[serde(flatten)]
    hardware: Hardware,
    /// The models that this PC runs faster than listening.
    suitable: Vec<ModelId>,
}

// The commands below touch drivers or the disk, so they run off the main
// thread to keep the window responsive.

#[tauri::command(async)]
pub fn get_hardware(state: State<'_, AppState>) -> HardwareInfo {
    let hardware = state.hardware().clone();
    HardwareInfo {
        suitable: state.models.suitable(&hardware),
        hardware,
    }
}

#[tauri::command(async)]
pub fn get_models(state: State<'_, AppState>) -> Snapshot {
    state.models.snapshot()
}

#[tauri::command(async)]
pub fn download_model(state: State<'_, AppState>, id: ModelId) -> Result<Snapshot, String> {
    state.models.start_download(id)?;
    Ok(state.models.snapshot())
}

#[tauri::command(async)]
pub fn cancel_download(state: State<'_, AppState>) -> Snapshot {
    state.models.cancel_download();
    state.models.snapshot()
}

#[tauri::command(async)]
pub fn delete_model(state: State<'_, AppState>, id: ModelId) -> Result<Snapshot, String> {
    if state.speeches.is_busy() {
        return Err("A model is in use. Wait until the speech is done or stop it.".into());
    }
    state.speeches.unload(); // it may hold the file open
    state.models.delete(id)?;
    state.speeches.forget_unpacked();
    Ok(state.models.snapshot())
}

/// The user's own first.
#[tauri::command]
pub fn get_voices(state: State<'_, AppState>) -> Vec<Voice> {
    let mut voices = state.own.list();
    voices.extend_from_slice(VOICES);
    voices
}

fn options(state: &AppState, choice: Choice) -> Result<Options, String> {
    let voice = state.voice(&choice.voice);
    let model = state.models.path(choice.model);
    Ok(Options {
        voice: voice.ok_or("This voice does not exist.")?,
        sample: state.own.sample(&choice.voice),
        choice,
        model: model.ok_or("The model for this voice is not installed.")?,
        gpu: state.gpu(),
    })
}

/// Makes the short sample of a voice, if there is none yet.
#[tauri::command(async)]
pub fn make_sample(state: State<'_, AppState>, voice: String) -> Result<(), String> {
    let voice = state.voice(&voice).ok_or("This voice does not exist.")?;
    if voice.origin != Origin::Ready {
        return Ok(());
    }
    let choice = Choice::plain(&voice, voice.models[0]);
    let options = options(&state, choice)?;
    state.speeches.sample(&options).map(drop)
}

#[tauri::command(async)]
pub fn get_speeches(state: State<'_, AppState>) -> Vec<Speech> {
    state.speeches.list()
}

/// Starts in the background.
#[tauri::command(async)]
pub fn speak(
    state: State<'_, AppState>,
    text: String,
    choice: Choice,
) -> Result<Vec<Speech>, String> {
    let options = options(&state, choice.clone())?;
    state.speeches.speak(text, options)?;
    // Only for the next start, so a failure does not matter. It is logged.
    let _ = update(&state, |s| {
        s.voice = choice.voice;
        s.speed = choice.speed;
        s.model = choice.model;
        s.language = choice.language;
    });
    Ok(state.speeches.list())
}

/// Keeps what was made. Without anything, the row disappears.
#[tauri::command(async)]
pub fn stop_speech(state: State<'_, AppState>, id: u64) -> Vec<Speech> {
    state.speeches.stop(id);
    state.speeches.list()
}

/// With the voice and the model that it was started with.
fn options_of(state: &AppState, id: u64) -> Result<Options, String> {
    let row = state.speeches.list().into_iter().find(|row| row.id == id);
    let row = row.ok_or("This speech is no longer in the list.")?;
    options(state, row.choice)
}

/// Makes the rest in the background.
#[tauri::command(async)]
pub fn resume_speech(state: State<'_, AppState>, id: u64) -> Result<Vec<Speech>, String> {
    state.speeches.resume(id, options_of(&state, id)?)?;
    Ok(state.speeches.list())
}

#[tauri::command(async)]
pub fn get_pieces(state: State<'_, AppState>, id: u64) -> Result<Vec<PieceRow>, String> {
    state.speeches.pieces(id)
}

/// Returns when the part is replaced.
#[tauri::command(async)]
pub fn redo_piece(
    state: State<'_, AppState>,
    id: u64,
    piece: usize,
    text: String,
) -> Result<Vec<PieceRow>, String> {
    let options = options_of(&state, id)?;
    state.speeches.redo(id, piece, &text, &options)?;
    state.speeches.pieces(id)
}

/// Stops a voice or a part in the making.
#[tauri::command(async)]
pub fn cancel_making(state: State<'_, AppState>) {
    state.speeches.cancel_making();
}

#[tauri::command(async)]
pub fn speech_text(state: State<'_, AppState>, id: u64) -> Result<String, String> {
    state.speeches.text(id)
}

#[tauri::command(async)]
pub fn delete_speech(state: State<'_, AppState>, id: u64) -> Result<Vec<Speech>, String> {
    state.speeches.delete(id)?;
    Ok(state.speeches.list())
}

/// The model in memory, if there is one.
#[tauri::command(async)]
pub fn get_loaded(state: State<'_, AppState>) -> Option<Loaded> {
    state.speeches.loaded()
}

/// Frees its memory, unless it is speaking.
#[tauri::command(async)]
pub fn unload_model(state: State<'_, AppState>) -> Option<Loaded> {
    state.speeches.unload();
    state.speeches.loaded()
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Mp3,
    Wav,
}

/// Asks where to save. Returns false when the dialog is closed.
#[tauri::command(async)]
pub fn save_speech(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: u64,
    format: Format,
) -> Result<bool, String> {
    let sound = state.speeches.sound(id);
    let sound = sound.ok_or("This speech is no longer in the list.")?;
    let extension = match format {
        Format::Mp3 => "mp3",
        Format::Wav => "wav",
    };
    let name = format!("{}.{extension}", title(&state.speeches.text(id)?));
    let Some(path) = ask_where(&window, &name, extension) else {
        return Ok(false);
    };
    match format {
        Format::Mp3 => mp3::convert(&sound, &path).and_then(|()| label::mp3(&path)),
        Format::Wav => std::fs::copy(&sound, &path).and_then(|_| label::wav(&path)),
    }
    .map_err(|e| {
        log::error!("saving as {extension} failed: {e:?}");
        match format {
            Format::Mp3 => {
                "The MP3 could not be saved. Try another folder, or save it as WAV instead."
            }
            Format::Wav => "The file could not be saved there. Try another folder.",
        }
    })?;
    Ok(true)
}

fn ask_where(window: &WebviewWindow, name: &str, extension: &str) -> Option<PathBuf> {
    // Tests cannot operate system dialogs, so debug builds let them answer.
    if cfg!(debug_assertions)
        && let Some(path) = std::env::var_os("UNMETERED_TEST_SAVE")
    {
        return Some(path.into());
    }
    window
        .dialog()
        .file()
        .set_parent(window)
        .set_file_name(name)
        .add_filter(extension.to_uppercase(), &[extension])
        .blocking_save_file()
        .and_then(|path| path.into_path().ok())
}
