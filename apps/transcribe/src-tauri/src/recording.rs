//! Recording from the microphone. It starts only when the user asks, and the
//! window shows it on every page until it ends.

use crate::{
    AppState,
    files::{JobList, list, options},
};
use tauri::{AppHandle, Manager, State, WebviewWindow, Window};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use unmetered_transcribe_core::{
    microphone,
    recorder::{Open, Status},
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
    state.recorder.start(path, source(), move |length_ms| {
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
            closing.state::<AppState>().recorder.stop();
            if let Err(e) = closing.destroy() {
                log::error!("closing the window failed: {e}");
            }
        });
}

fn set_title(app: &AppHandle, title: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_title(title);
    }
}

/// Tests must not depend on a microphone, nor record the person testing.
fn source() -> Open {
    #[cfg(debug_assertions)]
    if std::env::var_os("UNMETERED_TEST_MIC").is_some() {
        return test_microphone::open;
    }
    microphone::open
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

    pub fn open() -> Result<Box<dyn Source>, Problem> {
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
