//! Transcription logic for Unmetered Transcribe, independent of the window.

pub mod dictation;
pub mod engine;
pub mod export;
pub mod jobs;
pub mod models;
pub mod speakers;

use std::time::Duration;
use unmetered_desktop_core::recorder::Recorder;
pub use unmetered_transcribe_protocol::{Segment, Turn};

/// What Whisper works with, in samples per second, so recordings need no
/// conversion later.
pub const SAMPLE_RATE: u32 = 16_000;

/// Stops forgotten recordings after 12 hours, at about 1.4 GB.
pub fn recorder() -> Recorder {
    Recorder::new(SAMPLE_RATE, Duration::from_secs(12 * 3600))
}
