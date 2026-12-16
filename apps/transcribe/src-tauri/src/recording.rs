//! Recording from the microphone. It starts only when the user asks, and the
//! window shows it on every page until it ends.

use crate::{
    AppState, dictation,
    files::{JobList, list, options},
};
use std::sync::PoisonError;
use tauri::{AppHandle, Manager, State, WebviewWindow, Window};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use unmetered_transcribe_core::{
    microphone,
    recorder::{Problem, Source, Status},
};

const TITLE: &str = "Unmetered Transcribe";

#[tauri::command(async)]
pub fn start_recording(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Status, String> {
    // Checked first, so that nobody records for an hour without a model.
    let options = options(&state)?;
    let (id, path) = state.jobs.new_recording();
    let app = window.app_handle().clone();
    let source = source(state.settings.get().microphone);
    state.recorder.start(path, source, move |length_ms| {
        let added =
            length_ms.map(|ms| app.state::<AppState>().jobs.add_recording(id, ms, &options));
        if let Some(Err(e)) = added {
            log::error!("a recording was saved but not started: {e}");
        }
        set_title(&app, TITLE);
    })?;
    // Also visible in the taskbar while the window is minimized.
    set_title(window.app_handle(), &format!("Recording - {TITLE}"));
    let status = state.recorder.status();
    if !state.recorder.is_recording() {
        set_title(window.app_handle(), TITLE); // it ended in the meantime
    }
    Ok(status)
}

/// Ends the recording and adds it to the list.
#[tauri::command(async)]
pub fn stop_recording(state: State<'_, AppState>) -> JobList {
    state.recorder.stop();
    list(&state)
}

#[tauri::command(async)]
pub fn get_recording(state: State<'_, AppState>) -> Status {
    state.recorder.status()
}

/// Asks before closing the window ends a recording.
pub fn confirm_close(window: &Window) {
    let closing = window.clone();
    window
        .dialog()
        .message("A recording is running. It will be saved, and you can transcribe it next time.")
        .title("Stop recording and close?")
        .parent(window)
        .buttons(MessageDialogButtons::OkCancelCustom(
            "Stop and close".into(),
            "Keep recording".into(),
        ))
        .show(move |close| {
            if !close {
                return;
            }
            let state = closing.state::<AppState>();
            state.recorder.stop();
            let closed = if stays_in_tray(&state) {
                closing.hide()
            } else {
                closing.destroy()
            };
            if let Err(e) = closed {
                log::error!("closing the window failed: {e}");
            }
        });
}

/// Asks before the app ends while files are being transcribed.
pub fn confirm_stop(app: &AppHandle, window: Option<&Window>) {
    let mut dialog = app
        .dialog()
        .message(
            "Files are still being transcribed. If you close the app now, they are not finished \
             and have to be added again. Recordings are kept.",
        )
        .title("Stop transcribing and close?")
        .buttons(MessageDialogButtons::OkCancelCustom(
            "Stop and close".into(),
            "Keep going".into(),
        ));
    if let Some(window) = window {
        dialog = dialog.parent(window);
    }
    let app = app.clone();
    dialog.show(move |close| {
        if close {
            dictation::quit(&app);
        }
    });
}

/// Closing the window must not end dictation, which works without it. When the
/// shortcut could not be registered there is no tray icon to come back from.
pub fn stays_in_tray(state: &AppState) -> bool {
    let problem = state.dictation_problem.lock();
    state.settings.get().dictation && problem.unwrap_or_else(PoisonError::into_inner).is_none()
}

fn set_title(app: &AppHandle, title: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_title(title);
    }
}

/// Tests must not depend on a microphone, nor record the person testing.
pub fn source(id: Option<String>) -> impl FnOnce() -> Result<Box<dyn Source>, Problem> + Send {
    move || {
        #[cfg(debug_assertions)]
        if std::env::var_os("UNMETERED_TEST_MIC").is_some() {
            return test_microphone::open(id.as_deref());
        }
        microphone::open(id.as_deref())
    }
}

#[cfg(debug_assertions)]
mod test_microphone {
    use std::time::Instant;
    use unmetered_transcribe_core::recorder::{Problem, SAMPLE_RATE, Source};

    /// A square wave in real time.
    struct Tone {
        start: Instant,
        sent: u64,
    }

    pub fn open(id: Option<&str>) -> Result<Box<dyn Source>, Problem> {
        if id.is_some_and(|id| id != "test") {
            return Err(Problem::NotConnected);
        }
        if std::env::var("UNMETERED_TEST_MIC").as_deref() == Ok("denied") {
            return Err(Problem::Denied);
        }
        Ok(Box::new(Tone {
            start: Instant::now(),
            sent: 0,
        }))
    }

    impl Source for Tone {
        fn name(&self) -> String {
            "Test microphone".into()
        }

        fn read(&mut self, out: &mut Vec<i16>) -> Result<(), Problem> {
            let due = self.start.elapsed().as_millis() as u64 * u64::from(SAMPLE_RATE) / 1000;
            out.extend((self.sent..due).map(|i| if i / 20 % 2 == 0 { 4000 } else { -4000 }));
            self.sent = due;
            Ok(())
        }
    }
}
