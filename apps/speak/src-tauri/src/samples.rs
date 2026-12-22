//! Making own voices: from a recording, a sound file or a description. The
//! microphone is used only between "Record" and "Stop", for at most half a
//! minute, while the window shows it.

use crate::AppState;
use std::{
    sync::{Mutex, PoisonError},
    time::Duration,
};
use tauri::{
    AppHandle, Manager, State,
    ipc::{InvokeBody, Request},
};
use unmetered_desktop_core::{
    microphone,
    recorder::{Recorder, Status},
};
use unmetered_speak_core::{SAMPLE_RATE, models::ModelId, own::Draft, voices::Voice, wav};

const LONGEST: Duration = Duration::from_secs(30);

pub struct Samples {
    recorder: Recorder,
    /// What became of the last recording, until the page asks for it.
    recorded: Mutex<Option<Result<Draft, String>>>,
}

impl Default for Samples {
    fn default() -> Self {
        Self {
            recorder: Recorder::new(SAMPLE_RATE, LONGEST),
            recorded: Mutex::default(),
        }
    }
}

impl Samples {
    /// Returns what was there before.
    fn set(&self, result: Option<Result<Draft, String>>) -> Option<Result<Draft, String>> {
        let recorded = self.recorded.lock();
        std::mem::replace(
            &mut recorded.unwrap_or_else(PoisonError::into_inner),
            result,
        )
    }
}

/// Listens to the microphone chosen in Windows.
#[tauri::command(async)]
pub fn start_sample(app: AppHandle, state: State<'_, AppState>) -> Result<Status, String> {
    let path = state.own.recording_file();
    let _ = std::fs::remove_file(&path); // from a recording that failed
    state.samples.set(None);
    let recording = path.clone();
    let finished = move |length: Option<u64>| {
        let state = app.state::<AppState>();
        // Without any sound the recorder explains why.
        let draft = length.map(|_| {
            let samples = wav::read(&recording).map_err(|e| {
                log::error!("reading a recording failed: {:?}", e.kind());
                "The recording could not be read. Try again."
            })?;
            state.own.add_sample(&samples)
        });
        let _ = std::fs::remove_file(&recording);
        state.samples.set(draft);
    };
    let recorder = &state.samples.recorder;
    recorder.start(path, || microphone::open(None, SAMPLE_RATE), finished)?;
    Ok(recorder.status())
}

#[tauri::command(async)]
pub fn get_sample(state: State<'_, AppState>) -> Status {
    state.samples.recorder.status()
}

/// Ends the recording, unless it has already ended by itself.
#[tauri::command(async)]
pub fn stop_sample(state: State<'_, AppState>) -> Result<Draft, String> {
    let recorder = &state.samples.recorder;
    recorder.stop();
    state.samples.set(None).unwrap_or_else(|| {
        let notice = recorder.status().notice;
        Err(notice.unwrap_or_else(|| "Nothing was recorded.".into()))
    })
}

/// The sound of a file the user chose, already read by the page: 16 bit, one
/// channel, `SAMPLE_RATE`.
#[tauri::command(async)]
pub fn add_sample(state: State<'_, AppState>, request: Request<'_>) -> Result<Draft, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("This file could not be read.".into());
    };
    let samples = bytes.as_chunks().0.iter();
    let samples: Vec<_> = samples.map(|s| i16::from_le_bytes(*s)).collect();
    state.own.add_sample(&samples)
}

/// Returns when the voice is made.
#[tauri::command(async)]
pub fn describe_voice(state: State<'_, AppState>, description: String) -> Result<Draft, String> {
    let model = state.models.path(ModelId::Description);
    let model = model.ok_or("The model for this is not installed.")?;
    let gpu = state.gpu();
    state
        .speeches
        .describe(&description, &model, gpu, &state.own)
}

/// Keeps a sample as a voice. `allowed` is the user's word that a cloned person
/// agreed.
#[tauri::command(async)]
pub fn save_voice(
    state: State<'_, AppState>,
    draft: u64,
    name: String,
    said: String,
    allowed: bool,
) -> Result<Voice, String> {
    if !allowed {
        return Err("Confirm that you may clone this voice.".into());
    }
    state.own.save(draft, &name, &said)
}

/// Deletes what was not saved. Also ends a recording and a voice in the making.
#[tauri::command(async)]
pub fn drop_samples(state: State<'_, AppState>) {
    state.speeches.cancel_making();
    state.samples.recorder.stop();
    state.samples.set(None);
    state.own.clear_drafts();
}

#[tauri::command(async)]
pub fn delete_voice(state: State<'_, AppState>, id: String) -> Result<(), String> {
    if state.speeches.is_busy() {
        return Err("A voice is in use. Wait until the speech is done or cancel it.".into());
    }
    state.own.delete(&id)
}
