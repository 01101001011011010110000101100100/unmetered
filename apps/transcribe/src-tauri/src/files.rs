//! Adding files, following their progress and getting the text out. The page
//! never sends or receives file paths: files come from the system's own
//! dialogs or from being dropped on the window.

use crate::{AppState, recording};
use serde::Serialize;
use std::{
    io,
    path::{Path, PathBuf},
};
use tauri::{
    AppHandle, DragDropEvent, Emitter, Manager, State, WebviewWindow, Window, WindowEvent,
};
use tauri_plugin_dialog::{DialogExt, FilePath};
use unmetered_transcribe_core::{
    Segment,
    export::{Format, export},
    jobs::{Job, Match, Options},
    models::Tier,
};

/// Types Windows can usually read. "All files" stays available.
const MEDIA: &[&str] = &[
    "mp3", "wav", "m4a", "aac", "flac", "wma", "ogg", "opus", "mp4", "m4v", "mov", "mkv", "webm",
    "avi", "wmv", "3gp",
];

#[derive(Serialize)]
pub struct JobList {
    jobs: Vec<Job>,
    /// The model that new files will use. `None` when none is installed.
    tier: Option<Tier>,
}

pub fn list(state: &AppState) -> JobList {
    JobList {
        jobs: state.jobs.list(),
        tier: state.models.usable(state.settings.get().tier),
    }
}

/// How to transcribe what is added now. Fails without a speech model.
pub fn options(state: &AppState) -> Result<Options, String> {
    let settings = state.settings.get();
    let tier = state
        .models
        .usable(settings.tier)
        .ok_or("Download a speech model on the Models page first.")?;
    let pc = state.hardware();
    Ok(Options {
        tier,
        language: settings.language,
        gpu: settings.gpu && pc.vulkan && !pc.gpus.is_empty(),
    })
}

fn add(state: &AppState, paths: Vec<PathBuf>) -> Result<(), String> {
    state.jobs.add(paths, &options(state)?)
}

/// Tells the page about files dragged over or dropped on the window.
#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Dragged {
    Over,
    Left,
    Added,
    Refused { message: String },
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if window.label() != "main" {
        // The dictation bar goes only when dictation is turned off.
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
        }
        return;
    }
    let drag = match event {
        WindowEvent::DragDrop(drag) => drag,
        WindowEvent::CloseRequested { api, .. } => {
            let state = window.state::<AppState>();
            if state.recorder.is_recording() {
                api.prevent_close();
                recording::confirm_close(window);
            } else if recording::stays_in_tray(&state) {
                api.prevent_close();
                if let Err(e) = window.hide() {
                    log::error!("hiding the window failed: {e}");
                }
            } else if state.jobs.is_busy() {
                api.prevent_close();
                recording::confirm_stop(window.app_handle(), Some(window));
            }
            return;
        }
        _ => return,
    };
    let app = window.app_handle().clone();
    let tell = |app: &AppHandle, dragged: Dragged| {
        if let Err(e) = app.emit_to("main", "files", dragged) {
            log::warn!("telling the page about dragged files failed: {e}");
        }
    };
    match drag {
        DragDropEvent::Enter { .. } => tell(&app, Dragged::Over),
        DragDropEvent::Leave => tell(&app, Dragged::Left),
        DragDropEvent::Drop { paths, .. } => {
            let paths = paths.clone();
            // Network drives can be slow; keep the window responsive.
            tauri::async_runtime::spawn_blocking(move || {
                let result = add(&app.state::<AppState>(), paths);
                tell(
                    &app,
                    result.map_or_else(|message| Dragged::Refused { message }, |()| Dragged::Added),
                );
            });
        }
        _ => {}
    }
}

#[tauri::command(async)]
pub fn get_jobs(state: State<'_, AppState>) -> JobList {
    list(&state)
}

/// The rows whose name or text contains `words`.
#[tauri::command(async)]
pub fn search_jobs(state: State<'_, AppState>, words: String) -> Vec<Match> {
    state.jobs.search(&words)
}

/// Opens the system's file dialog. Adds nothing when it is closed.
#[tauri::command(async)]
pub fn pick_files(window: WebviewWindow, state: State<'_, AppState>) -> Result<JobList, String> {
    let picked = test_path("UNMETERED_TEST_PICK")
        .map(|p| vec![p])
        .or_else(|| {
            let files = window
                .dialog()
                .file()
                .set_parent(&window)
                .set_title("Choose audio or video files")
                .add_filter("Audio and video", MEDIA)
                .add_filter("All files", &["*"])
                .blocking_pick_files()?;
            Some(files.into_iter().filter_map(local).collect())
        });
    if let Some(paths) = picked {
        add(&state, paths)?;
    }
    Ok(list(&state))
}

#[tauri::command(async)]
pub fn cancel_job(state: State<'_, AppState>, id: u64) -> Result<JobList, String> {
    state.jobs.cancel(id)?;
    Ok(list(&state))
}

#[tauri::command(async)]
pub fn retry_job(state: State<'_, AppState>, id: u64) -> Result<JobList, String> {
    state.jobs.retry(id, &options(&state)?)?;
    Ok(list(&state))
}

#[tauri::command(async)]
pub fn remove_job(state: State<'_, AppState>, id: u64) -> Result<JobList, String> {
    state.jobs.remove(id)?;
    Ok(list(&state))
}

#[tauri::command(async)]
pub fn get_transcript(state: State<'_, AppState>, id: u64) -> Result<Vec<Segment>, String> {
    state.jobs.segments(id)
}

#[tauri::command(async)]
pub fn edit_segment(
    state: State<'_, AppState>,
    id: u64,
    index: usize,
    text: String,
) -> Result<(), String> {
    state.jobs.edit(id, index, &text)
}

/// Finds out who speaks when, in the background. `people` is how many, if known.
#[tauri::command(async)]
pub fn label_speakers(
    state: State<'_, AppState>,
    id: u64,
    people: Option<u8>,
) -> Result<JobList, String> {
    state.jobs.label_speakers(id, people)?;
    Ok(list(&state))
}

#[tauri::command(async)]
pub fn rename_speaker(
    state: State<'_, AppState>,
    id: u64,
    speaker: usize,
    name: String,
) -> Result<JobList, String> {
    state.jobs.rename_speaker(id, speaker, &name)?;
    Ok(list(&state))
}

/// Who said the sections from `first` to `last`. Without `speaker`, someone new.
#[tauri::command(async)]
pub fn set_speaker(
    state: State<'_, AppState>,
    id: u64,
    first: usize,
    last: usize,
    speaker: Option<usize>,
) -> Result<JobList, String> {
    state.jobs.set_speaker(id, first, last, speaker)?;
    Ok(list(&state))
}

#[tauri::command(async)]
pub fn clear_speakers(state: State<'_, AppState>, id: u64) -> Result<JobList, String> {
    state.jobs.clear_speakers(id)?;
    Ok(list(&state))
}

/// Plain text for the clipboard.
#[tauri::command(async)]
pub fn transcript_text(state: State<'_, AppState>, id: u64) -> Result<String, String> {
    write_out(&state, id, Format::Txt)
}

fn write_out(state: &AppState, id: u64, format: Format) -> Result<String, String> {
    let (segments, speakers) = state.jobs.transcript(id)?;
    Ok(export(&segments, &speakers, format))
}

/// Asks where to save. Returns false when the dialog is closed.
#[tauri::command(async)]
pub fn export_transcript(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: u64,
    format: Format,
) -> Result<bool, String> {
    let content = write_out(&state, id, format)?;
    let extension = format.extension();
    let name = format!("{}.{extension}", state.jobs.title(id)?);
    save_as(&window, &name, extension, |path| {
        std::fs::write(path, &content)
    })
}

/// Saves a copy of the sound of a recording.
#[tauri::command(async)]
pub fn export_recording(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: u64,
) -> Result<bool, String> {
    let sound = state.jobs.recording(id)?;
    let name = format!("{}.wav", state.jobs.title(id)?);
    save_as(&window, &name, "wav", |path| {
        std::fs::copy(&sound, path).map(drop)
    })
}

fn save_as(
    window: &WebviewWindow,
    name: &str,
    extension: &str,
    write: impl FnOnce(&Path) -> io::Result<()>,
) -> Result<bool, String> {
    let path = test_path("UNMETERED_TEST_SAVE").or_else(|| {
        window
            .dialog()
            .file()
            .set_parent(window)
            .set_file_name(name)
            .add_filter(extension.to_uppercase(), &[extension])
            .blocking_save_file()
            .and_then(local)
    });
    let Some(path) = path else {
        return Ok(false);
    };
    write(&path).map_err(|e| {
        log::error!("exporting failed: {:?}", e.kind());
        "The file could not be saved there. Try another folder."
    })?;
    Ok(true)
}

fn local(path: FilePath) -> Option<PathBuf> {
    path.into_path().ok()
}

/// Tests cannot operate system dialogs, so debug builds let them answer.
fn test_path(variable: &str) -> Option<PathBuf> {
    if cfg!(debug_assertions) {
        std::env::var_os(variable).map(PathBuf::from)
    } else {
        None
    }
}
