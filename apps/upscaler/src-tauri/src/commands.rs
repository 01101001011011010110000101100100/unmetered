//! Commands the window may call. Error text is shown to the user, so it says
//! what happened and never includes file names.

use crate::{
    AppState,
    settings::{Settings, Theme},
};
use serde::Serialize;
use std::path::PathBuf;
use tauri::{AppHandle, State, WebviewWindow, Wry};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder};
use unmetered_desktop_core::{hardware::Hardware, open::open_outside};
use unmetered_upscale_core::{
    models::{ModelId, Snapshot},
    queue::{self, Added},
    studio::{self, Format, Options},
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
    update(&state, |s| s.gpu = gpu)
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

// The commands below touch drivers or the disk, so they run off the main
// thread to keep the window responsive.

#[tauri::command(async)]
pub fn get_hardware(state: State<'_, AppState>) -> Hardware {
    state.hardware().clone()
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
    let work = state.studio.snapshot().work;
    if work.is_some_and(|w| w.model == id) {
        return Err("This model is in use. Wait until the image is done or stop it.".into());
    }
    if state.queue.is_running() && state.queue.plan().model == id {
        return Err("The queue is using this model. Pause it first.".into());
    }
    state.models.delete(id)?;
    Ok(state.models.snapshot())
}

#[tauri::command(async)]
pub fn get_studio(state: State<'_, AppState>) -> studio::Snapshot {
    state.studio.snapshot()
}

fn options(state: &AppState, model: ModelId, scale: u32) -> Result<Options, String> {
    if !matches!(scale, 2 | 4) {
        return Err("Choose 2x or 4x.".into());
    }
    let file = state.models.path(model);
    Ok(Options {
        model,
        file: file.ok_or("This model is not installed.")?,
        scale,
        gpu: state.gpu(),
        // More threads than real cores do not make it faster.
        threads: (state.hardware().threads / 2).clamp(1, 32) as u16,
    })
}

/// Starts in the background.
#[tauri::command(async)]
pub fn enlarge(
    state: State<'_, AppState>,
    model: ModelId,
    scale: u32,
) -> Result<studio::Snapshot, String> {
    if state.queue.is_running() {
        return Err("The queue is working. Pause it first.".into());
    }
    state.studio.enlarge(options(&state, model, scale)?)?;
    // Only for the next start, so a failure does not matter. It is logged.
    let _ = update(&state, |s| {
        s.model = model;
        s.scale = scale;
    });
    Ok(state.studio.snapshot())
}

#[tauri::command(async)]
pub fn stop(state: State<'_, AppState>) {
    state.studio.stop();
}

/// Asks where to save. Returns false when the dialog is closed.
#[tauri::command(async)]
pub fn save(
    window: WebviewWindow,
    state: State<'_, AppState>,
    format: Format,
) -> Result<bool, String> {
    let name = state.studio.suggested_name();
    let name = name.ok_or("There is no result to save.")?;
    let Some(path) = ask_where(&window, &name, format) else {
        return Ok(false);
    };
    state.studio.save(&path, format)?;
    Ok(true)
}

#[tauri::command(async)]
pub fn get_queue(state: State<'_, AppState>) -> queue::Snapshot {
    state.queue.snapshot()
}

#[tauri::command(async)]
pub fn get_queue_rows(state: State<'_, AppState>) -> Vec<queue::Row> {
    state.queue.rows()
}

/// Asks for images. Returns nothing when the dialog is closed, or when a single
/// image was opened.
#[tauri::command(async)]
pub fn add_images(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Option<Added>, String> {
    let paths = test_answer("UNMETERED_TEST_OPEN").map(|p| vec![p]);
    let paths = paths.or_else(|| {
        let dialog = images(&window).blocking_pick_files()?;
        Some(
            dialog
                .into_iter()
                .filter_map(|p| p.into_path().ok())
                .collect(),
        )
    });
    paths.map_or(Ok(None), |p| state.take(&p))
}

/// Asks for a folder. Returns nothing when the dialog is closed.
#[tauri::command(async)]
pub fn add_folder(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Option<Added>, String> {
    let path = ask_folder(&window, "UNMETERED_TEST_FOLDER");
    path.map_or(Ok(None), |p| state.take(&[p]))
}

#[tauri::command(async)]
pub fn set_queue(
    state: State<'_, AppState>,
    model: ModelId,
    scale: u32,
    format: Format,
) -> Result<queue::Snapshot, String> {
    if !matches!(scale, 2 | 4) {
        return Err("Choose 2x or 4x.".into());
    }
    state.queue.set_plan(|plan| {
        plan.model = model;
        plan.scale = scale;
        plan.format = format;
    })?;
    let _ = update(&state, |s| {
        s.model = model;
        s.scale = scale;
    });
    Ok(state.queue.snapshot())
}

/// Asks where results go. Nothing changes when the dialog is closed.
#[tauri::command(async)]
pub fn choose_output(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<queue::Snapshot, String> {
    if let Some(path) = ask_folder(&window, "UNMETERED_TEST_OUTPUT") {
        state.queue.set_plan(|plan| plan.output = Some(path))?;
    }
    Ok(state.queue.snapshot())
}

/// Results go next to each original again.
#[tauri::command(async)]
pub fn reset_output(state: State<'_, AppState>) -> Result<queue::Snapshot, String> {
    state.queue.set_plan(|plan| plan.output = None)?;
    Ok(state.queue.snapshot())
}

#[tauri::command(async)]
pub fn start_queue(state: State<'_, AppState>) -> Result<queue::Snapshot, String> {
    if state.studio.snapshot().work.is_some() {
        return Err("An image is being enlarged. Wait until it is done, or stop it.".into());
    }
    let plan = state.queue.plan();
    state
        .queue
        .start(options(&state, plan.model, plan.scale)?)?;
    Ok(state.queue.snapshot())
}

#[tauri::command(async)]
pub fn pause_queue(state: State<'_, AppState>) {
    state.queue.pause();
}

/// What failed waits again.
#[tauri::command(async)]
pub fn retry_queue(state: State<'_, AppState>) -> Result<queue::Snapshot, String> {
    state.queue.retry()?;
    Ok(state.queue.snapshot())
}

#[tauri::command(async)]
pub fn remove_from_queue(state: State<'_, AppState>, id: u64) -> Result<queue::Snapshot, String> {
    state.queue.remove(id)?;
    Ok(state.queue.snapshot())
}

/// Removes the finished rows, or all of them. Never deletes a file.
#[tauri::command(async)]
pub fn clear_queue(state: State<'_, AppState>, all: bool) -> Result<queue::Snapshot, String> {
    state.queue.clear(all)?;
    Ok(state.queue.snapshot())
}

/// Opens the folder with a result.
#[tauri::command(async)]
pub fn open_result(state: State<'_, AppState>, id: u64) -> Result<(), String> {
    show(state.queue.result_folder(id))
}

/// Opens the folder that was chosen for the results.
#[tauri::command(async)]
pub fn open_output(state: State<'_, AppState>) -> Result<(), String> {
    show(state.queue.plan().output)
}

fn show(folder: Option<PathBuf>) -> Result<(), String> {
    let folder = folder.filter(|f| f.is_dir());
    let folder = folder.ok_or("This folder no longer exists.")?;
    // Tests must not open windows.
    if test_answer("UNMETERED_TEST_DATA_DIR").is_some() {
        return Ok(());
    }
    open_outside(folder).map_err(|e| {
        log::error!("opening a folder failed: {:?}", e.kind());
        "The folder could not be opened.".to_owned()
    })
}

/// Tests cannot operate system dialogs, so debug builds let them answer.
fn test_answer(name: &str) -> Option<PathBuf> {
    let answer = std::env::var_os(name).filter(|_| cfg!(debug_assertions));
    answer.map(PathBuf::from)
}

fn images(window: &WebviewWindow) -> FileDialogBuilder<Wry> {
    let dialog = window.dialog().file().set_parent(window);
    dialog.add_filter("Images", &queue::ENDINGS)
}

fn ask_folder(window: &WebviewWindow, test: &str) -> Option<PathBuf> {
    test_answer(test).or_else(|| {
        let dialog = window.dialog().file().set_parent(window);
        dialog.blocking_pick_folder()?.into_path().ok()
    })
}

fn ask_where(window: &WebviewWindow, name: &str, format: Format) -> Option<PathBuf> {
    test_answer("UNMETERED_TEST_SAVE").or_else(|| {
        let (kind, endings): (_, &[_]) = match format {
            Format::Png => ("PNG", &["png"]),
            Format::Jpeg => ("JPEG", &["jpg", "jpeg"]),
        };
        let dialog = window.dialog().file().set_parent(window);
        let dialog = dialog.set_file_name(format!("{name}.{}", endings[0]));
        let dialog = dialog.add_filter(kind, endings);
        dialog.blocking_save_file()?.into_path().ok()
    })
}
