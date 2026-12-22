// No console window in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod samples;
mod settings;
mod sound;

use settings::Settings;
use std::{error::Error, path::PathBuf, sync::OnceLock};
use tauri::{
    App, AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder,
    webview::NewWindowResponse,
};
use unmetered_desktop_core::{
    alert,
    hardware::{self, Hardware},
    logging::FileLog,
    open::open_support_link,
    store::{Loaded, Store},
};
use unmetered_speak_core::{
    models::{self, Model, Models},
    own::OwnVoices,
    speeches::{Dirs, Speeches},
    voices::{self, Voice},
};

pub struct AppState {
    settings: Store<Settings>,
    logs_dir: PathBuf,
    /// True when unreadable settings were set aside during this start.
    settings_reset: bool,
    models: Models,
    speeches: Speeches,
    own: OwnVoices,
    samples: samples::Samples,
    /// Detected once, when first needed.
    hardware: OnceLock<Hardware>,
}

impl AppState {
    fn hardware(&self) -> &Hardware {
        self.hardware.get_or_init(hardware::detect)
    }

    fn voice(&self, id: &str) -> Option<Voice> {
        self.own.find(id).or_else(|| voices::find(id).cloned())
    }

    /// Whether to try the graphics card first. Looking for it takes a moment.
    fn gpu(&self) -> bool {
        self.settings.get().gpu && self.hardware().vulkan
    }
}

fn main() {
    tauri::Builder::default()
        // First, so a second launch only brings the open window forward.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_main(app)
        }))
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol(sound::SCHEME, sound::serve)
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
            commands::set_gpu,
            commands::get_voices,
            commands::make_sample,
            commands::get_speeches,
            commands::speak,
            commands::stop_speech,
            commands::resume_speech,
            commands::get_pieces,
            commands::redo_piece,
            commands::cancel_making,
            commands::speech_text,
            commands::save_speech,
            commands::delete_speech,
            commands::get_loaded,
            commands::unload_model,
            samples::start_sample,
            samples::get_sample,
            samples::stop_sample,
            samples::add_sample,
            samples::describe_voice,
            samples::save_voice,
            samples::drop_samples,
            samples::delete_voice,
        ])
        .setup(|app| setup(app).inspect_err(|e| cannot_start(e.as_ref())))
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| cannot_start(&e));
}

/// Without this, nothing at all would happen after a double click.
fn cannot_start(error: &dyn Error) -> ! {
    log::error!("the app could not start: {error}");
    alert(
        "Unmetered Speak",
        "Unmetered Speak could not start. Restart the PC and try again. If that does not \
         help, install the app again. Your models and settings are kept.",
    );
    std::process::exit(1)
}

fn setup(app: &mut App) -> Result<(), Box<dyn Error>> {
    let dirs = data_dirs(app.handle())?;
    // The app stays usable without a log, for example on a full disk.
    if let Ok(log) = FileLog::open(&dirs.logs, "speak") {
        let _ = log.install();
    }
    log::info!("started version {}", app.package_info().version);

    let (settings, loaded) = Store::<Settings>::open(dirs.config.join("settings.json"))?;
    let settings_reset = matches!(loaded, Loaded::Recovered(_));
    if settings_reset {
        log::warn!("settings were unreadable; kept a backup and used defaults");
    }
    let theme = settings.get().theme;
    // Before the window exists, so its first command finds the state.
    app.manage(AppState {
        settings,
        logs_dir: dirs.logs,
        settings_reset,
        models: Models::new(dirs.local.join("models"), catalog()),
        speeches: Speeches::open(
            Dirs {
                speeches: dirs.local.join("speeches"),
                samples: dirs.local.join("samples"),
                unpacked: dirs.local.join("unpacked"),
            },
            engine(),
        ),
        own: OwnVoices::open(dirs.local.join("voices")),
        samples: samples::Samples::default(),
        hardware: OnceLock::new(),
    });

    let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
        .title("Unmetered Speak")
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
    let window = place(window).build()?;
    if test_port().is_some() {
        // Windows ignores such a place while it creates the window.
        window.set_position(PhysicalPosition::new(-20_000, -20_000))?;
        window.show()?;
    }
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

/// In the middle of the screen, or out of sight and silent for the tests, so
/// that the PC can be used while they run.
fn place<'a, M: Manager<tauri::Wry>>(
    window: WebviewWindowBuilder<'a, tauri::Wry, M>,
) -> WebviewWindowBuilder<'a, tauri::Wry, M> {
    let Some(port) = test_port() else {
        // Small or enlarged screens: the title bar must stay reachable.
        return window.center().prevent_overflow();
    };
    window
        .visible(false)
        .focused(false)
        .focusable(false)
        .skip_taskbar(true)
        // Setting arguments replaces the defaults, so repeat them. Windows that
        // nobody sees would otherwise stop drawing.
        .additional_browser_args(&format!(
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
            model.file.url = url.to_owned().into();
            model.file.bytes = bytes.parse().expect("UNMETERED_TEST_MODEL size");
            model.file.sha256 = sha256.to_owned().into();
        }
    }
    catalog
}

/// The engine lies next to the app. During development it comes from
/// `scripts/build-engine.cmd`, or from the tests.
fn engine() -> PathBuf {
    let exe = std::env::current_exe().unwrap_or_default();
    let installed = exe.with_file_name("speak-engine.exe");
    #[cfg(debug_assertions)]
    {
        if let Some(test) = std::env::var_os("UNMETERED_TEST_ENGINE") {
            return test.into();
        }
        if !installed.exists() {
            return PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("binaries/speak-engine-x86_64-pc-windows-msvc.exe");
        }
    }
    installed
}

struct DataDirs {
    config: PathBuf,
    logs: PathBuf,
    /// Models and sound, never in the roaming profile because they are large.
    /// Every version of the app uses this folder, so a model is downloaded only
    /// once.
    local: PathBuf,
}

/// Debug builds accept an override so that tests never touch real user data;
/// release builds ignore it.
fn data_dirs(app: &AppHandle) -> tauri::Result<DataDirs> {
    #[cfg(debug_assertions)]
    if let Some(dir) = std::env::var_os("UNMETERED_TEST_DATA_DIR") {
        let dir = PathBuf::from(dir);
        return Ok(DataDirs {
            logs: dir.join("logs"),
            local: dir.clone(),
            config: dir,
        });
    }
    let path = app.path();
    Ok(DataDirs {
        config: path.app_config_dir()?,
        logs: path.app_log_dir()?,
        local: path.app_local_data_dir()?,
    })
}
