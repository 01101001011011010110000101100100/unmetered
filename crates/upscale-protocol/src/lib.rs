//! Messages between the app and its image engine, which runs as a separate
//! process. The app writes one `Request` as a line of JSON to the engine's
//! stdin. The engine answers with one `Event` per line on stdout and exits
//! after the last. It also exits when stdin closes, so it never outlives the
//! app.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// Larger images are refused before they are decoded.
pub const MAX_PIXELS: u64 = 64_000_000;
/// Four times this still fits into a JPEG file.
pub const MAX_SIDE: u32 = 16_000;
/// The result is also cut into squares of this size for the window.
pub const TILE: u32 = 1024;
/// The longer side of the small copy of the result for the window.
const FIT: u32 = 2048;

/// How many pixels of a result become one in its small copy.
pub fn fit_factor(width: u32, height: u32) -> u32 {
    width.max(height).div_ceil(FIT)
}

/// Names of what the engine writes for the window, as JPEG or PNG.
pub const BEFORE: &str = "before";
pub const SMALL: &str = "small";
/// The full result, always PNG.
pub const RESULT: &str = "result.png";
pub fn tile_name(column: u32, row: u32) -> String {
    format!("{column}-{row}")
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "task",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Request {
    /// Checks an image and writes `BEFORE` into the folder.
    Open { image: PathBuf, folder: PathBuf },
    /// Writes `RESULT` into the folder.
    Enlarge {
        image: PathBuf,
        folder: PathBuf,
        network: Network,
        /// The file with the network's numbers.
        model: PathBuf,
        /// 2 or 4
        scale: u32,
        /// Use the graphics card instead of the processor.
        gpu: bool,
        threads: u16,
        /// Also writes `SMALL` and the tiles, to show the result. Otherwise the
        /// result is read back, as nobody looks at it.
        view: bool,
    },
    /// Writes a result as JPEG, with white behind what is transparent.
    Jpeg { image: PathBuf, output: PathBuf },
}

/// What is inside a model file.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Network {
    /// realesr-general-x4v3
    Fast,
    /// RealESRGAN x4plus
    Photo,
    /// RealESRGAN x4plus anime 6B
    Drawing,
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
    /// From 0 to 1.
    Progress { done: f32 },
    /// The last message: everything is written. Sizes are those of the image
    /// or of the result.
    Done {
        width: u32,
        height: u32,
        /// Some of it is see-through.
        transparent: bool,
    },
    /// The last message.
    Failed { reason: Failure },
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Failure {
    /// The image is damaged or of another kind.
    Image,
    /// The image is larger than `MAX_PIXELS` or `MAX_SIDE`.
    TooLarge,
    /// The model could not be loaded.
    Model,
    /// This engine cannot use a graphics card on this PC.
    NoGpu,
    /// Enlarging failed, for example out of memory.
    Engine,
    /// A file could not be written, for example on a full disk.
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
            json(&Event::Failed {
                reason: Failure::TooLarge
            }),
            r#"{"event":"failed","reason":"tooLarge"}"#
        );
        let open = Request::Open {
            image: "a".into(),
            folder: "b".into(),
        };
        assert_eq!(
            serde_json::to_string(&open).unwrap(),
            r#"{"task":"open","image":"a","folder":"b"}"#
        );
    }

    #[test]
    fn the_small_copy_is_never_larger_than_the_window_needs() {
        assert_eq!(fit_factor(10, 2048), 1);
        assert_eq!(fit_factor(2049, 10), 2);
        assert_eq!(fit_factor(16_000, 12_000), 8);
    }
}
