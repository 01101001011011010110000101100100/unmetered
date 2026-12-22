// No console window in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod dictation;
mod files;
mod recording;
mod settings;
mod sound;

use dictation::{Overlay, Press};
use settings::Settings;
use std::{
    error::Error,
    path::PathBuf,
    sync::{Arc, Mutex, OnceLock, mpsc},
};
use tauri::{
    App, AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder,
    webview::NewWindowResponse,
};
use unmetered_desktop_core::{
    alert,
    hardware::{self, Hardware},
    logging::FileLog,
    open::open_support_link,
    recorder::Recorder,
    store::{Loaded, Store},
};
use unmetered_transcribe_core::{
    dictation::Dictation,
    engine::Engines,
    jobs::Jobs,
    models::{self, Model, ModelFile, Models},
};

pub struct AppState {
    settings: Store<Settings>,
    logs_dir: PathBuf,
    /// True when unreadable settings were set aside during this start.
    settings_reset: bool,
    models: Models,
    jobs: Jobs,
    recorder: Recorder,
    dictation: Dictation,
    /// Answered on a thread of their own.
    presses: mpsc::Sender<Press>,
    /// Why dictation is off although the user wants it.
    dictation_problem: Mutex<Option<String>>,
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
        .plugin(tauri_plugin_single_instance::init(|app, _args, _| {
            // Tests cannot press a shortcut without disturbing the keyboard.
            #[cfg(debug_assertions)]
            match _args.get(1).map(String::as_str) {
                Some("--shortcut-down") => return dictation::press(app, Press::Down(0)),
                Some("--shortcut-up") => return dictation::press(app, Press::Up),
                _ => {}
            }
            show_main(app)
        }))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(dictation::on_shortcut)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol(sound::SCHEME, sound::serve)
        .on_window_event(files::on_window_event)
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::get_settings,
            commands::set_theme,
            commands::open_logs,
            commands::open_document,
            commands::get_hardware,
            commands::get_models,
            commands::download_model,
            commands::cancel_download,
            commands::delete_model,
            commands::set_options,
            commands::get_microphones,
            commands::set_microphone,
            dictation::set_dictation,
            dictation::close_overlay,
            files::get_jobs,
            files::search_jobs,
            files::pick_files,
            files::cancel_job,
            files::retry_job,
            files::remove_job,
            files::get_transcript,
            files::edit_segment,
            files::label_speakers,
            files::rename_speaker,
            files::set_speaker,
            files::clear_speakers,
            files::transcript_text,
            files::export_transcript,
            files::export_recording,
            recording::start_recording,
            recording::stop_recording,
            recording::get_recording,
        ])
        .setup(|app| setup(app).inspect_err(|e| cannot_start(e.as_ref())))
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| cannot_start(&e));
}

/// Without this, nothing at all would happen after a double click.
fn cannot_start(error: &dyn Error) -> ! {
    log::error!("the app could not start: {error}");
    alert(
        "Unmetered Transcribe",
        "Unmetered Transcribe could not start. Restart the PC and try again. If that does not \
         help, install the app again. Your transcripts and recordings are kept.",
    );
    std::process::exit(1)
}

fn setup(app: &mut App) -> Result<(), Box<dyn Error>> {
    let DataDirs {
        config: config_dir,
        logs: logs_dir,
        models: models_dir,
        transcripts: transcripts_dir,
        recordings: recordings_dir,
        dictation: dictation_dir,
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
    let (speech, speakers) = catalog();
    let models = Models::new(models_dir, speech, speakers);
    let jobs = Jobs::open(transcripts_dir, recordings_dir, engines(), models.clone());
    let overlay = Arc::new(Overlay::new(app.handle().clone()));
    let dictation = Dictation::new(dictation_dir, engines(), models.clone(), overlay);
    let (presses, pressed) = mpsc::channel();
    // Before the window exists, so its first command finds the state.
    app.manage(AppState {
        settings,
        logs_dir,
        settings_reset,
        models,
        jobs,
        recorder: unmetered_transcribe_core::recorder(),
        dictation,
        presses,
        dictation_problem: Mutex::default(),
        hardware: OnceLock::new(),
    });

    let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
        .title("Unmetered Transcribe")
        .inner_size(960.0, 680.0)
        .min_inner_size(480.0, 420.0)
        // The native theme also drives prefers-color-scheme, so the first
        // paint already has the right colors.
        .theme(theme.native())
        // The only links lead to the project's own pages.
        .on_new_window(|url, _| {
            open_support_link(url.as_str());
            NewWindowResponse::Deny
        });
    let window = allow_test_debugging(window);
    if test_port().is_some() {
        let window = window
            .visible(false)
            .focused(false)
            .focusable(false)
            .skip_taskbar(true)
            .build()?;
        // Windows ignores such a place while it creates the window.
        window.set_position(OUT_OF_SIGHT)?;
        window.show()?;
    } else {
        // Small or enlarged screens: the title bar must stay reachable.
        window.center().prevent_overflow().build()?;
    }
    dictation::setup(app, pressed)?;
    Ok(())
}

/// The port where the end-to-end tests attach. Never set in release builds.
fn test_port() -> Option<u16> {
    if !cfg!(debug_assertions) {
        return None;
    }
    std::env::var("UNMETERED_TEST_DEBUG_PORT")
        .ok()?
        .parse()
        .ok()
}

/// Where the tests put windows, so that the PC can be used while they run.
const OUT_OF_SIGHT: PhysicalPosition<i32> = PhysicalPosition::new(-20_000, -20_000);

/// Lets the end-to-end tests attach to the window, silently. Changes nothing in
/// release builds. Windows that share a profile must all be given the same
/// arguments.
fn allow_test_debugging<'a, M: Manager<tauri::Wry>>(
    window: WebviewWindowBuilder<'a, tauri::Wry, M>,
) -> WebviewWindowBuilder<'a, tauri::Wry, M> {
    let Some(port) = test_port() else {
        return window;
    };
    // Setting arguments replaces the defaults, so repeat them. Windows that
    // nobody sees would otherwise stop drawing.
    window.additional_browser_args(&format!(
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion \
         --mute-audio --remote-debugging-port={port}"
    ))
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        if test_port().is_none() {
            let _ = window.set_focus();
        }
    }
}

/// Debug builds can replace every model with one small file from a test server,
/// given as "url bytes sha256". Release builds always use the real models.
fn catalog() -> (Vec<Model>, [ModelFile; 2]) {
    #[allow(unused_mut)]
    let (mut catalog, mut speakers) = (models::catalog(), models::speaker_files());
    #[cfg(debug_assertions)]
    if let Ok(test) = std::env::var("UNMETERED_TEST_MODEL") {
        let parts: Vec<_> = test.split(' ').collect();
        let [url, bytes, sha256] = parts[..] else {
            panic!("UNMETERED_TEST_MODEL needs a url, size and hash");
        };
        let files = catalog.iter_mut().map(|m| &mut m.file);
        for file in files.chain(&mut speakers) {
            file.url = url.to_owned().into();
            file.bytes = bytes.parse().expect("UNMETERED_TEST_MODEL size");
            file.sha256 = sha256.to_owned().into();
        }
    }
    (catalog, speakers)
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
    /// Sound that is deleted as soon as it has become text.
    dictation: PathBuf,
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
            dictation: dir.join("dictation"),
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
        dictation: local.join("dictation"),
    })
}
