//! Dictation into other programs: the shortcut, the small bar on the screen
//! and the tray icon. All three exist only while the user has it turned on.

use crate::{
    AppState, OUT_OF_SIGHT, allow_test_debugging, commands::save, files::options, recording,
    settings::Settings, show_main, test_port,
};
use serde::Serialize;
use std::{
    sync::{Mutex, PoisonError, mpsc::Receiver},
    thread,
    time::Duration,
};
use tauri::{
    App, AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder,
    menu::{MenuBuilder, MenuEvent},
    tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent},
};
use tauri_plugin_global_shortcut::{
    Code, GlobalShortcutExt, Shortcut, ShortcutEvent, ShortcutState,
};
use unmetered_desktop_core::{
    field::{self, Field},
    insert::{self, InsertError, Outcome},
};
use unmetered_transcribe_core::dictation::{Delivery, Host, View};

const OVERLAY: &str = "overlay";
const TRAY: &str = "tray";
const WIDTH: f64 = 348.0;
const HEIGHT: f64 = 76.0;
/// Space between the bar and the taskbar.
const MARGIN: f64 = 24.0;

/// What the user asked for outside the main window.
pub enum Press {
    /// The shortcut went down while this window was in front.
    Down(isize),
    Up,
    Escape,
    CopyLast,
    Quit,
}

/// Checks a shortcut such as "Ctrl+Alt+KeyD".
pub fn parse(shortcut: &str) -> Result<Shortcut, String> {
    let parsed: Shortcut = shortcut
        .parse()
        .map_err(|_| "That key cannot be used in a shortcut.")?;
    // One modifier is not enough: Ctrl+V or Shift+A would stop working
    // everywhere, and Ctrl+V is also how the text is inserted.
    if parsed.mods.bits().count_ones() < 2 {
        return Err("Use at least two of Ctrl, Alt, Shift and Win, together with a key.".into());
    }
    Ok(parsed)
}

fn escape() -> Shortcut {
    Shortcut::new(None, Code::Escape)
}

/// Runs on the main thread, so it only passes the event on. Waiting here for
/// anything that itself needs the main thread would freeze the app.
pub fn on_shortcut(app: &AppHandle, shortcut: &Shortcut, event: ShortcutEvent) {
    press(
        app,
        match event.state() {
            ShortcutState::Pressed if *shortcut == escape() => Press::Escape,
            ShortcutState::Pressed => Press::Down(insert::foreground()),
            ShortcutState::Released if *shortcut == escape() => return,
            ShortcutState::Released => Press::Up,
        },
    );
}

pub fn press(app: &AppHandle, press: Press) {
    if app.state::<AppState>().presses.send(press).is_err() {
        log::error!("the dictation thread has ended");
    }
}

/// Creates the tray icon and turns dictation on if the user wants it.
pub fn setup(app: &App, presses: Receiver<Press>) -> tauri::Result<()> {
    build_tray(app)?;
    let handle = app.handle().clone();
    thread::Builder::new()
        .name("shortcuts".into())
        .spawn(move || {
            for press in presses {
                answer(&handle, press);
            }
        })?;
    let state = app.state::<AppState>();
    let settings = state.settings.get();
    if settings.dictation
        && let Err(problem) = turn_on(app.handle(), &settings.shortcut)
    {
        *state
            .dictation_problem
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = Some(problem);
    }
    Ok(())
}

fn answer(app: &AppHandle, press: Press) {
    let state = app.state::<AppState>();
    let dictation = &state.dictation;
    let settings = state.settings.get();
    match press {
        Press::Down(_) if dictation.is_active() => {
            if !settings.hold {
                dictation.finish();
            }
        }
        Press::Down(target) => {
            let options = if state.recorder.is_recording() {
                Err("A recording is running. Stop it before you dictate.".into())
            } else {
                options(&state)
            };
            let open = recording::source(settings.microphone);
            dictation.start(target, options, settings.live_words, open);
        }
        Press::Up => {
            if settings.hold {
                dictation.finish();
            }
        }
        Press::Escape => dictation.cancel(),
        Press::CopyLast => {
            if let Some(text) = dictation.last_text()
                && let Err(e) = insert::copy(&text)
            {
                log::error!("copying the last dictation failed: {e:?}");
            }
        }
        Press::Quit if app.state::<AppState>().jobs.is_busy() => recording::confirm_stop(app, None),
        Press::Quit => quit(app),
    }
}

/// Saves a running recording first, and lets a dictation delete its sound.
pub fn quit(app: &AppHandle) {
    let state = app.state::<AppState>();
    state.dictation.cancel();
    state.recorder.stop();
    for _ in 0..40 {
        if !state.dictation.is_active() {
            break;
        }
        thread::sleep(Duration::from_millis(50));
    }
    app.exit(0);
}

fn turn_on(app: &AppHandle, shortcut: &str) -> Result<(), String> {
    app.global_shortcut()
        .register(parse(shortcut)?)
        .map_err(|e| {
            log::warn!("registering the shortcut failed: {e}");
            "Another program already uses this shortcut. Choose a different one."
        })?;
    if app.get_webview_window(OVERLAY).is_none()
        && let Err(e) = build_overlay(app)
    {
        log::error!("creating the dictation bar failed: {e}");
        turn_off(app, shortcut);
        return Err("Dictation could not be started.".into());
    }
    show_tray(app, true);
    Ok(())
}

fn turn_off(app: &AppHandle, shortcut: &str) {
    app.state::<AppState>().dictation.cancel();
    if let Ok(shortcut) = parse(shortcut)
        && app.global_shortcut().is_registered(shortcut)
        && let Err(e) = app.global_shortcut().unregister(shortcut)
    {
        log::warn!("releasing the shortcut failed: {e}");
    }
    show_tray(app, false);
}

/// Without the tray icon, nobody could reach the app once its window is hidden.
fn show_tray(app: &AppHandle, visible: bool) {
    if let Some(Err(e)) = app.tray_by_id(TRAY).map(|tray| tray.set_visible(visible)) {
        log::error!("changing the tray icon failed: {e}");
    }
}

#[tauri::command(async)]
pub fn set_dictation(
    app: AppHandle,
    state: State<'_, AppState>,
    enabled: bool,
    shortcut: String,
    hold: bool,
    live_words: bool,
) -> Result<Settings, String> {
    parse(&shortcut)?;
    let old = state.settings.get();
    if old.dictation {
        turn_off(&app, &old.shortcut);
    }
    if enabled && let Err(problem) = turn_on(&app, &shortcut) {
        if old.dictation && old.shortcut != shortcut {
            let _ = turn_on(&app, &old.shortcut); // it worked a moment ago
        }
        return Err(problem);
    }
    if !enabled && let Some(overlay) = app.get_webview_window(OVERLAY) {
        // Otherwise this window would keep the app running after the main one
        // is closed.
        let _ = overlay.destroy();
    }
    *state
        .dictation_problem
        .lock()
        .unwrap_or_else(PoisonError::into_inner) = None;
    save(&state, |s| {
        s.dictation = enabled;
        s.shortcut = shortcut;
        s.hold = hold;
        s.live_words = live_words;
    })
}

/// The close button on the bar.
#[tauri::command(async)]
pub fn close_overlay(state: State<'_, AppState>) {
    state.dictation.cancel();
    state.dictation.dismiss();
}

fn build_overlay(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let window = WebviewWindowBuilder::new(app, OVERLAY, WebviewUrl::App("overlay.html".into()))
        .title("Unmetered Transcribe dictation")
        .inner_size(WIDTH, HEIGHT)
        .resizable(false)
        .decorations(false)
        .shadow(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        // The program being dictated into must keep the keyboard, even when
        // the bar is clicked.
        .focusable(false)
        .focused(false)
        .visible(false)
        .disable_drag_drop_handler();
    allow_test_debugging(window).build()
}

fn build_tray(app: &App) -> tauri::Result<TrayIcon> {
    let menu = MenuBuilder::new(app)
        .text("open", "Open Unmetered Transcribe")
        .text("copy", "Copy last dictation")
        .separator()
        .text("quit", "Quit")
        .build()?;
    let mut tray = TrayIconBuilder::with_id(TRAY)
        .tooltip("Unmetered Transcribe")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(
            |app: &AppHandle, event: MenuEvent| match event.id().as_ref() {
                "open" => show_main(app),
                "copy" => press(app, Press::CopyLast),
                "quit" => press(app, Press::Quit),
                _ => {}
            },
        )
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    let tray = tray.build(app)?;
    tray.set_visible(false)?;
    Ok(tray)
}

/// Shows the bar and inserts the text.
pub struct Overlay {
    app: AppHandle,
    shown: Mutex<Shown>,
}

#[derive(Default)]
struct Shown {
    visible: bool,
    target: isize,
    program: Option<String>,
    /// Whether Escape belongs to the dictation now. `None` when not asked for.
    escape: Option<bool>,
}

#[derive(Serialize, Clone)]
struct Update<'a> {
    #[serde(flatten)]
    view: &'a View,
    /// The program that gets the text.
    program: Option<&'a str>,
    /// Escape cancels.
    escape: bool,
}

impl Overlay {
    pub fn new(app: AppHandle) -> Self {
        Self {
            app,
            shown: Mutex::default(),
        }
    }

    /// Bottom center of the screen that the user is working on.
    fn place(&self, window: &WebviewWindow, target: isize) -> tauri::Result<()> {
        let current = insert::center(target)
            .and_then(|(x, y)| window.monitor_from_point(x.into(), y.into()).ok()?);
        let Some(monitor) = current.or(window.primary_monitor()?) else {
            return Ok(());
        };
        let (area, scale) = (monitor.work_area(), monitor.scale_factor());
        let (width, height) = (WIDTH * scale, HEIGHT * scale);
        let x = f64::from(area.position.x) + (f64::from(area.size.width) - width) / 2.0;
        let bottom = f64::from(area.position.y) + f64::from(area.size.height);
        let y = bottom - height - MARGIN * scale;
        window.set_position(PhysicalPosition::new(x, y))?;
        // Screens can have different scales, so the size comes second.
        window.set_size(PhysicalSize::new(width, height))?;
        if test_port().is_some() {
            window.set_position(OUT_OF_SIGHT)?;
        }
        Ok(())
    }
}

impl Host for Overlay {
    fn show(&self, target: isize, view: &View) {
        let mut shown = self.shown.lock().unwrap_or_else(PoisonError::into_inner);
        let running = matches!(view, View::Listening { .. } | View::Writing { .. });
        // Escape is borrowed from other programs only while it is needed.
        if running && shown.escape.is_none() {
            shown.escape = Some(self.app.global_shortcut().register(escape()).is_ok());
        } else if !running && shown.escape.take() == Some(true) {
            let _ = self.app.global_shortcut().unregister(escape());
        }
        // Gone when dictation was turned off in the middle of one.
        let Some(window) = self.app.get_webview_window(OVERLAY) else {
            shown.visible = false;
            return;
        };
        if *view != View::Hidden && (!shown.visible || shown.target != target) {
            shown.target = target;
            shown.program = insert::program_name(target);
            if running {
                // Apart, as a slow program must not hold up the bar.
                thread::spawn(field::prepare);
            }
        }
        let update = Update {
            view,
            program: shown.program.as_deref(),
            escape: shown.escape == Some(true),
        };
        let mut result = self.app.emit_to(OVERLAY, "dictation", update);
        if *view == View::Hidden {
            result = result.and(window.hide());
            shown.visible = false;
        } else if !shown.visible {
            result = result.and(self.place(&window, target)).and(window.show());
            shown.visible = true;
        }
        if let Err(e) = result {
            log::warn!("updating the dictation bar failed: {e}");
        }
    }

    fn deliver(&self, target: isize, text: &str) -> Delivery {
        // Tests must not touch the clipboard or type into other windows.
        #[cfg(debug_assertions)]
        if let Some(path) = std::env::var_os("UNMETERED_TEST_INSERT") {
            return match std::fs::write(path, text) {
                Ok(()) => match std::env::var("UNMETERED_TEST_FIELD").as_deref() {
                    Ok("other") => Delivery::Copied,
                    Ok("unknown") => Delivery::Pasted,
                    _ => Delivery::Inserted,
                },
                Err(_) => Delivery::Unknown,
            };
        }
        let copy = || insert::copy(text).map_or(Delivery::Unknown, |()| Delivery::Copied);
        let field = if insert::foreground() == target {
            field::focused(target)
        } else {
            Field::Unknown // `paste` refuses other windows
        };
        // Some programs take the text even when they have no place for it.
        if field == Field::Other {
            return copy();
        }
        match insert::paste(target, text) {
            Ok(Outcome::Pasted) if field == Field::Text => Delivery::Inserted,
            Ok(Outcome::Pasted) => Delivery::Pasted,
            Ok(Outcome::LeftOnClipboard) => Delivery::Copied,
            Ok(Outcome::ClipboardTaken) => Delivery::Unknown,
            // It holds something that cannot be put back, so it stays.
            Err(InsertError::Clipboard) => Delivery::Unknown,
            Err(reason) => {
                log::info!("dictated text was not inserted: {reason:?}");
                copy()
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shortcuts_need_two_modifiers_and_a_key() {
        for good in ["Ctrl+Alt+KeyD", "Ctrl+Shift+Space", "Alt+Super+F9"] {
            assert!(parse(good).is_ok(), "{good}");
        }
        for bad in ["", "KeyD", "Ctrl+KeyV", "Ctrl+Alt", "Ctrl+Alt+Nope"] {
            assert!(parse(bad).is_err(), "{bad}");
        }
        assert!(parse("Escape").is_err() && escape().mods.is_empty());
    }
}
