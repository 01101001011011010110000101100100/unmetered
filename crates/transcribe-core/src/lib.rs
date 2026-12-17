//! Transcription logic for Unmetered Transcribe, independent of the window.

pub mod dictation;
pub mod engine;
pub mod export;
pub mod jobs;
pub mod microphone;
pub mod models;
pub mod recorder;
pub mod speakers;

pub use unmetered_transcribe_protocol::{Segment, Turn};
