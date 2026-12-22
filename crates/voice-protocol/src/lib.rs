//! Messages between the app and its speech engine, which runs as a separate
//! process. The app writes a `Request` as a line of JSON to the engine's stdin.
//! The engine answers with one `Event` per line on stdout and keeps the model
//! for the next request, which must be for the same model, graphics card and
//! processor. It exits after a failure and when stdin closes, so it never
//! outlives the app.

pub mod wav;

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// What every model of the app makes, in samples per second.
pub const SAMPLE_RATE: u32 = 24_000;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub model: PathBuf,
    /// Parts of the model are unpacked here and kept for the next time.
    pub unpacked: PathBuf,
    /// A new WAV file: 16 bit, one channel, `SAMPLE_RATE`. Complete after each
    /// part.
    pub output: PathBuf,
    /// Adds to an existing file instead, after this many samples. What follows
    /// them is cut off.
    pub continue_at: Option<u64>,
    pub voice: Voice,
    pub parts: Vec<Part>,
    /// Use the graphics card instead of the processor.
    pub gpu: bool,
    pub threads: u16,
}

/// Which kind of model it is, with everything that this kind understands.
/// Languages are codes such as "en"; without one the model decides. Samples are
/// files made by `wav::write`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Voice {
    /// Kokoro
    Small {
        /// Such as "af_heart".
        name: String,
        /// 1 is the voice's normal speed.
        speed: f32,
    },
    /// Qwen3-TTS CustomVoice
    Expressive {
        /// Such as "ryan".
        name: String,
        /// How to say it, in words. May be empty.
        directions: String,
        language: Option<String>,
    },
    /// Qwen3-TTS Base
    Cloned {
        sample: PathBuf,
        /// The words in the sample, which bring the voice closer.
        said: Option<String>,
        language: Option<String>,
    },
    /// Qwen3-TTS VoiceDesign: a new voice each time.
    Described { description: String },
    /// Chatterbox Multilingual
    ClonedLanguages {
        sample: PathBuf,
        language: String,
        /// From 0 to 1; 0.5 is normal.
        emotion: f32,
    },
    /// Chatterbox Turbo
    Turbo,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Part {
    /// One or a few sentences. For the small model, sounds in the symbols of
    /// Kokoro, at most 510.
    pub text: String,
    /// Silence after it.
    pub pause_ms: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// The model is loaded.
    Started {
        /// The graphics card in use. `None` means the processor.
        gpu: Option<String>,
    },
    /// This many parts of the request are in the file, which now has this many
    /// samples.
    Progress { parts: usize, samples: u64 },
    /// The last message for a request: the file is complete. Counts all of it.
    Done { duration_ms: u64 },
    /// The last message: the engine exits.
    Failed { reason: Failure },
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Failure {
    /// The model could not be loaded.
    Model,
    /// This engine cannot use a graphics card on this PC.
    NoGpu,
    /// The processor lacks instructions this engine needs.
    Processor,
    /// The voice's sample is missing or damaged.
    Sample,
    /// Making the sound failed, for example out of memory.
    Engine,
    /// The sound could not be written, for example on a full disk.
    Disk,
}

impl Failure {
    /// Whether the processor might still manage it.
    pub fn depends_on_gpu(self) -> bool {
        matches!(self, Self::NoGpu | Self::Engine | Self::Model)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_messages_are_stable() {
        let json = |e: &Event| serde_json::to_string(e).unwrap();
        assert_eq!(
            json(&Event::Started { gpu: None }),
            r#"{"event":"started","gpu":null}"#
        );
        assert_eq!(
            json(&Event::Done { duration_ms: 5 }),
            r#"{"event":"done","durationMs":5}"#
        );
        assert_eq!(
            json(&Event::Failed {
                reason: Failure::NoGpu
            }),
            r#"{"event":"failed","reason":"noGpu"}"#
        );
    }
    #[test]
    fn sound_files_are_read_back() {
        let path = std::env::temp_dir().join(format!("unmetered-{}.wav", std::process::id()));
        wav::write(&path, &[1, -2, i16::MAX]).unwrap();
        assert_eq!(wav::read(&path).unwrap(), [1, -2, i16::MAX]);
        std::fs::write(&path, b"RIFF something else").unwrap();
        assert!(wav::read(&path).is_err());
        let _ = std::fs::remove_file(path);
    }
}
