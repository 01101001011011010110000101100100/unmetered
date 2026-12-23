// No console window in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod settings;
mod view;

use serde::Serialize;
use settings::Settings;
use std::{error::Error, path::PathBuf, sync::OnceLock};
use tauri::{
    App, AppHandle, DragDropEvent, Emitter, Manager, PhysicalPosition, RunEvent, WebviewUrl,
    WebviewWindowBuilder, WindowEvent, webview::NewWindowResponse,
};
use unmetered_desktop_core::{
    alert,
    hardware::{self, Hardware},
    logging::FileLog,
    open::open_support_link,
    store::{Loaded, Store},
};
use unmetered_upscale_core::{
    models::{self, Model, Models},
    queue::{Added, Queue},
    studio::Studio,
};

pub struct AppState {
    settings: Store<Settings>,
    logs_dir: PathBuf,
    /// True when unreadable settings were set aside during this start.
    settings_reset: bool,
    models: Models,
    studio: Studio,
    queue: Queue,
    /// Detected once, when first needed.
    hardware: OnceLock<Hardware>,
}

impl AppState {
    fn hardware(&self) -> &Hardware {
        self.hardware.get_or_init(hardware::detect)
    }

    /// Whether to try the graphics card first. Looking for it takes a moment.
    fn gpu(&self) -> bool {
        self.settings.get().gpu && self.hardware().vulkan
    }

    /// A single image is opened, to compare it. Several, a folder, or anything
    /// while there is a list goes to the queue.
    fn take(&self, paths: &[PathBuf]) -> Result<Option<Added>, String> {
        if let [path] = paths
            && !path.is_dir()
            && self.queue.is_empty()
        {
            return self.studio.open(path).map(|()| None);
        }
        self.studio.check_idle()?;
        // Like the last choices, also those for a single image.
        if self.queue.is_empty() {
            let Settings { model, scale, .. } = self.settings.get();
            self.queue.set_plan(|plan| {
                plan.model = model;
                plan.scale = scale;
            })?;
        }
        let added = self.queue.add(paths)?;
        if added.images > 0 {
            self.studio.clear();
        }
        Ok(Some(added))
    }
}

fn main() {
    tauri::Builder::default()
        // First, so a second launch only brings the open window forward.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_main(app)
        }))
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol(view::SCHEME, view::serve)
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::get_settings,
            commands::set_theme,
            commands::set_gpu,
            commands::open_logs,
            commands::get_hardware,
            commands::get_models,
            commands::download_model,
            commands::cancel_download,
            commands::delete_model,
            commands::get_studio,
            commands::enlarge,
            commands::stop,
            commands::save,
            commands::get_queue,
            commands::get_queue_rows,
            commands::add_images,
            commands::add_folder,
            commands::set_queue,
            commands::choose_output,
            commands::reset_output,
            commands::start_queue,
            commands::pause_queue,
            commands::retry_queue,
            commands::remove_from_queue,
            commands::clear_queue,
            commands::open_result,
            commands::open_output,
        ])
        .setup(|app| setup(app).inspect_err(|e| cannot_start(e.as_ref())))
        .on_window_event(|window, event| {
            if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) = event {
                open_dropped(window.app_handle().clone(), paths.clone());
            }
        })
        .build(tauri::generate_context!())
        .unwrap_or_else(|e| cannot_start(&e))
        .run(|app, event| {
            if let RunEvent::Exit = event {
                let state = app.state::<AppState>();
                state.studio.close();
                state.queue.close();
            }
        });
}

/// What became of dropped files.
#[derive(Serialize, Clone, Default)]
struct Dropped {
    error: Option<String>,
    /// They went to the queue. Otherwise the image was opened.
    added: Option<Added>,
}

fn open_dropped(app: AppHandle, paths: Vec<PathBuf>) {
    tauri::async_runtime::spawn_blocking(move || {
        let done = app.state::<AppState>().take(&paths);
        let dropped = match done {
            Ok(added) => Dropped { error: None, added },
            Err(error) => Dropped {
                error: Some(error),
                added: None,
            },
        };
        let _ = app.emit("dropped", dropped);
    });
}

/// Without this, nothing at all would happen after a double click.
fn cannot_start(error: &dyn Error) -> ! {
    log::error!("the app could not start: {error}");
    alert(
        "Unmetered Upscaler",
        "Unmetered Upscaler could not start. Restart the PC and try again. If that does not \
         help, install the app again. Your models and settings are kept.",
    );
    std::process::exit(1)
}

fn setup(app: &mut App) -> Result<(), Box<dyn Error>> {
    let dirs = data_dirs(app.handle())?;
    // The app stays usable without a log, for example on a full disk.
    if let Ok(log) = FileLog::open(&dirs.logs, "upscaler") {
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
        models: Models::new(
            dirs.local.join("models"),
            beside_the_app("models", "../models"),
            catalog(),
        ),
        studio: Studio::new(dirs.local.join("work"), engine()),
        queue: Queue::open(
            dirs.local.join("queue.json"),
            dirs.local.join("queue"),
            engine(),
        ),
        hardware: OnceLock::new(),
    });

    let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
        .title("Unmetered Upscaler")
        .inner_size(1080.0, 760.0)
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

/// In the middle of the screen, or out of sight for the tests, so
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
             --remote-debugging-port={port}"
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

/// Debug builds can replace the downloaded models with one small file from a test server,
/// given as "url bytes sha256". Release builds always use the real models.
fn catalog() -> Vec<Model> {
    #[allow(unused_mut)]
    let mut catalog = models::catalog();
    #[cfg(debug_assertions)]
    if let Ok(test) = std::env::var("UNMETERED_TEST_MODEL") {
        use unmetered_upscale_core::models::ModelId;
        let parts: Vec<_> = test.split(' ').collect();
        let [url, bytes, sha256] = parts[..] else {
            panic!("UNMETERED_TEST_MODEL needs a url, size and hash");
        };
        for model in catalog.iter_mut().filter(|m| m.id != ModelId::Fast) {
            model.file.url = url.to_owned().into();
            model.file.bytes = bytes.parse().expect("UNMETERED_TEST_MODEL size");
            model.file.sha256 = sha256.to_owned().into();
        }
    }
    catalog
}

/// During development the engine comes from `scripts/build-engine.cmd`, or from
/// the tests.
fn engine() -> PathBuf {
    #[cfg(debug_assertions)]
    if let Some(test) = std::env::var_os("UNMETERED_TEST_ENGINE") {
        return test.into();
    }
    beside_the_app(
        "upscale-engine.exe",
        "binaries/upscale-engine-x86_64-pc-windows-msvc.exe",
    )
}

/// What the installer puts next to the app. Debug builds may take it from
/// `source` instead, relative to this package.
fn beside_the_app(name: &str, source: &str) -> PathBuf {
    let installed = std::env::current_exe()
        .unwrap_or_default()
        .with_file_name(name);
    if cfg!(debug_assertions) && !installed.exists() {
        return PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(source);
    }
    installed
}

struct DataDirs {
    config: PathBuf,
    logs: PathBuf,
    /// Models and images, never in the roaming profile because they are large.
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
