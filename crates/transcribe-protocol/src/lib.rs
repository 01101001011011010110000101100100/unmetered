//! Messages between the app and its speech engine, which runs as a separate
//! process. The app writes one `Request` as a line of JSON to the engine's
//! stdin and keeps stdin open; the engine exits when it closes, so it never
//! outlives the app. For a recording that is still being made, the app writes
//! `END_OF_SOUND` as a second line once the file is complete. The engine answers with one `Event` per line on stdout.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// Longer lines are treated as a broken engine.
pub const MAX_LINE_BYTES: u64 = 1024 * 1024;

pub const END_OF_SOUND: &str = "end";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub model: PathBuf,
    pub media: PathBuf,
    /// A Whisper language code such as "en". `None` detects the language.
    pub language: Option<String>,
    pub threads: u16,
    /// The file is a recording by this app that is still growing.
    pub live: bool,
    /// Also send `Preview` events during a live recording, if this PC is fast
    /// enough.
    pub preview: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// The file and the model are loaded.
    Started {
        /// The graphics card in use. `None` means the processor.
        gpu: Option<String>,
        /// `None` when the file does not say.
        duration_ms: Option<u64>,
    },
    Language {
        code: String,
    },
    /// Everything before this point has been transcribed.
    Progress {
        position_ms: u64,
    },
    Segment(Segment),
    /// What the sound after the last segment seems to say so far. Replaces the
    /// previous preview, and is itself replaced by the next segment.
    Preview {
        text: String,
    },
    /// Always the last message: the whole file was transcribed.
    Done,
    /// Always the last message: nothing more will follow.
    Failed {
        reason: Failure,
    },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Segment {
    pub start_ms: u64,
    pub end_ms: u64,
    /// Starts with a space where the language puts one between words.
    pub text: String,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Failure {
    /// The media file is missing or may not be read.
    Unreadable,
    /// Windows cannot decode this type of file, or the file is damaged.
    Unsupported,
    NoAudio,
    /// The speech model could not be loaded.
    Model,
    /// This engine cannot use a graphics card on this PC.
    NoGpu,
    /// The processor lacks instructions this engine needs.
    Processor,
    /// Transcription itself failed, for example out of memory.
    Engine,
}

impl Failure {
    /// The same file could work with the processor engine.
    pub fn depends_on_gpu(self) -> bool {
        matches!(self, Self::Model | Self::NoGpu | Self::Engine)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_wire_format_is_stable() {
        let cases = [
            (
                Event::Started {
                    gpu: None,
                    duration_ms: Some(5),
                },
                r#"{"event":"started","gpu":null,"durationMs":5}"#,
            ),
            (
                Event::Segment(Segment {
                    start_ms: 1,
                    end_ms: 2,
                    text: " h\u{e9}\n".into(),
                }),
                "{\"event\":\"segment\",\"startMs\":1,\"endMs\":2,\"text\":\" h\u{e9}\\n\"}",
            ),
            (
                Event::Failed {
                    reason: Failure::NoAudio,
                },
                r#"{"event":"failed","reason":"noAudio"}"#,
            ),
        ];
        for (event, json) in cases {
            assert_eq!(serde_json::to_string(&event).unwrap(), json);
            assert_eq!(serde_json::from_str::<Event>(json).unwrap(), event);
        }
    }
}
