// No console window in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod files;
mod recording;
mod settings;

use settings::Settings;
use std::{error::Error, path::PathBuf, sync::OnceLock};
use tauri::{App, AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use unmetered_desktop_core::{
    hardware::{self, Hardware},
    logging::FileLog,
    store::{Loaded, Store},
};
use unmetered_transcribe_core::{
    engine::Engines,
    jobs::Jobs,
    models::{self, Model, Models},
    recorder::Recorder,
};

pub struct AppState {
    settings: Store<Settings>,
    logs_dir: PathBuf,
    /// True when unreadable settings were set aside during this start.
    settings_reset: bool,
    models: Models,
    jobs: Jobs,
    recorder: Recorder,
    /// Detected once, when first needed.
    hardware: OnceLock<Hardware>,
}

impl AppState {
    fn hardware(&self) -> &Hardware {
        self.hardware.get_or_init(hardware::detect)
    }
}

fn main() {
    tauri::Builder::default()
        // First, so a second launch only brings the open window forward.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_main(app)
        }))
        .plugin(tauri_plugin_dialog::init())
        .on_window_event(files::on_window_event)
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::get_settings,
            commands::set_theme,
            commands::open_logs,
            commands::get_hardware,
            commands::get_models,
            commands::download_model,
            commands::cancel_download,
            commands::delete_model,
            commands::set_options,
            files::get_jobs,
            files::pick_files,
            files::cancel_job,
            files::retry_job,
            files::remove_job,
            files::get_transcript,
            files::edit_segment,
            files::transcript_text,
            files::export_transcript,
            files::export_recording,
            recording::start_recording,
            recording::stop_recording,
            recording::get_recording,
        ])
        .setup(setup)
        .run(tauri::generate_context!())
        .expect("failed to start Unmetered Transcribe");
}

fn setup(app: &mut App) -> Result<(), Box<dyn Error>> {
    let DataDirs {
        config: config_dir,
        logs: logs_dir,
        models: models_dir,
        transcripts: transcripts_dir,
        recordings: recordings_dir,
    } = data_dirs(app.handle())?;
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
    let models = Models::new(models_dir, catalog());
    let jobs = Jobs::open(transcripts_dir, recordings_dir, engines(), models.clone());
    // Before the window exists, so its first command finds the state.
    app.manage(AppState {
        settings,
        logs_dir,
        settings_reset,
        models,
        jobs,
        recorder: Recorder::default(),
        hardware: OnceLock::new(),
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

/// Debug builds can replace every model with one small file from a test server,
/// given as "url bytes sha256". Release builds always use the real models.
fn catalog() -> Vec<Model> {
    #[allow(unused_mut)]
    let mut catalog = models::catalog();
    #[cfg(debug_assertions)]
    if let Ok(test) = std::env::var("UNMETERED_TEST_MODEL") {
        let parts: Vec<_> = test.split(' ').collect();
        let [url, bytes, sha256] = parts[..] else {
            panic!("UNMETERED_TEST_MODEL needs a url, size and hash");
        };
        for model in &mut catalog {
            model.url = url.to_owned().into();
            model.bytes = bytes.parse().expect("UNMETERED_TEST_MODEL size");
            model.sha256 = sha256.to_owned().into();
        }
    }
    catalog
}

/// The engines lie next to the app. During development they come from
/// `scripts/build-engine.cmd`, or from the tests.
fn engines() -> Engines {
    let installed = |name: &str| {
        let exe = std::env::current_exe().unwrap_or_default();
        exe.with_file_name(format!("{name}.exe"))
    };
    let engines = Engines {
        cpu: installed("transcribe-engine-cpu"),
        gpu: installed("transcribe-engine-vulkan"),
    };
    #[cfg(debug_assertions)]
    {
        if let Some(test) = std::env::var_os("UNMETERED_TEST_ENGINE") {
            let test = PathBuf::from(test);
            return Engines {
                cpu: test.clone(),
                gpu: test,
            };
        }
        if !engines.cpu.exists() {
            let built = |name: &str| {
                PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .join("binaries")
                    .join(format!("{name}-x86_64-pc-windows-msvc.exe"))
            };
            return Engines {
                cpu: built("transcribe-engine-cpu"),
                gpu: built("transcribe-engine-vulkan"),
            };
        }
    }
    engines
}

struct DataDirs {
    config: PathBuf,
    logs: PathBuf,
    /// Never in the roaming profile: models are large.
    models: PathBuf,
    transcripts: PathBuf,
    recordings: PathBuf,
}

/// Folders for settings, logs, models, transcripts and recordings. Debug builds accept an override so that
/// tests never touch real user data; release builds ignore it.
fn data_dirs(app: &AppHandle) -> tauri::Result<DataDirs> {
    #[cfg(debug_assertions)]
    if let Some(dir) = std::env::var_os("UNMETERED_TEST_DATA_DIR") {
        let dir = PathBuf::from(dir);
        return Ok(DataDirs {
            logs: dir.join("logs"),
            models: dir.join("models"),
            transcripts: dir.join("transcripts"),
            recordings: dir.join("recordings"),
            config: dir,
        });
    }
    let path = app.path();
    let local = path.app_local_data_dir()?;
    Ok(DataDirs {
        config: path.app_config_dir()?,
        logs: path.app_log_dir()?,
        models: local.join("models"),
        transcripts: local.join("transcripts"),
        recordings: local.join("recordings"),
    })
}
