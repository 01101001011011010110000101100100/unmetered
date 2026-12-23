//! Running the engine, shared by the single image and the queue.

use crate::models::ModelId;
use serde::{Deserialize, Serialize};
use std::{
    fs, io,
    path::{Path, PathBuf},
    time::Instant,
};
use unmetered_desktop_core::process::{Canceller, RunError, run};
use unmetered_upscale_protocol::{Event, Failure, MAX_PIXELS, MAX_SIDE, Request};

/// Larger files cannot be images that the app accepts.
pub const MAX_FILE_BYTES: u64 = 1_000_000_000;

#[derive(Clone, Debug)]
pub struct Options {
    pub model: ModelId,
    pub file: PathBuf,
    pub scale: u32,
    pub gpu: bool,
    pub threads: u16,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    #[default]
    Png,
    Jpeg,
}

/// How far the engine is.
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Live {
    /// From 0 to 1. `None` until the model is loaded.
    pub progress: Option<f32>,
    /// `None` until it can be told.
    pub seconds_left: Option<f32>,
    /// The graphics card in use. `None` means the processor.
    pub gpu: Option<String>,
    /// The graphics card was tried and did not work.
    pub gpu_failed: bool,
}

/// Writes the result into `folder`. The processor takes over when the graphics
/// card fails. Returns the width and height.
pub fn enlarge(
    engine: &Path,
    image: &Path,
    folder: &Path,
    options: &Options,
    view: bool,
    canceller: &Canceller,
    mut on_change: impl FnMut(&Live),
) -> Result<(u32, u32), RunError<Failure>> {
    fs::create_dir_all(folder).map_err(|_| RunError::Failed(Failure::Disk))?;
    let mut live = Live::default();
    let mut attempt = |gpu: bool, live: &mut Live| {
        let request = Request::Enlarge {
            image: image.into(),
            folder: folder.into(),
            network: options.model.network(),
            model: options.file.clone(),
            scale: options.scale,
            gpu,
            threads: options.threads,
            view,
        };
        // The first piece also prepares the graphics card, so time starts there.
        let mut first: Option<(Instant, f32)> = None;
        run(engine, &request, canceller, |event| {
            match event {
                Event::Started { gpu } => {
                    live.gpu = gpu;
                    live.progress = Some(0.0);
                }
                Event::Progress { done } => {
                    live.progress = Some(done);
                    let (since, from) = *first.get_or_insert((Instant::now(), done));
                    if done > from {
                        let speed = since.elapsed().as_secs_f32() / (done - from);
                        live.seconds_left = Some(speed * (1.0 - done));
                    }
                }
                Event::Done { width, height, .. } => return Some(Ok((width, height))),
                Event::Failed { reason } => return Some(Err(reason)),
            }
            on_change(live);
            None
        })
    };
    let done = attempt(options.gpu, &mut live);
    let retry = match done {
        Err(RunError::Crashed) => options.gpu,
        Err(RunError::Failed(reason)) => options.gpu && reason.depends_on_gpu(),
        _ => false,
    };
    if !retry {
        return done;
    }
    log::warn!("the graphics card failed ({done:?}); using the processor");
    live = Live {
        gpu_failed: true,
        ..Live::default()
    };
    attempt(false, &mut live)
}

/// For everything but enlarging. Returns the width, the height and whether
/// something is transparent.
pub fn short_task(engine: &Path, request: &Request) -> Result<(u32, u32, bool), RunError<Failure>> {
    run(
        engine,
        request,
        &Canceller::default(),
        |event| match event {
            Event::Done {
                width,
                height,
                transparent,
            } => Some(Ok((width, height, transparent))),
            Event::Failed { reason } => Some(Err(reason)),
            Event::Started { .. } | Event::Progress { .. } => None,
        },
    )
}

pub fn too_large() -> String {
    format!(
        "This image is too large. The limit is {} million pixels, and {MAX_SIDE} on the longer side.",
        MAX_PIXELS / 1_000_000
    )
}

pub fn message(error: RunError<Failure>) -> String {
    match error {
        RunError::Failed(Failure::Image) => {
            "This file is damaged or not an image that the app can read. It reads PNG, JPEG, WebP and BMP."
        }
        RunError::Failed(Failure::TooLarge) => return too_large(),
        RunError::Failed(Failure::Disk) => {
            "There is not enough space on the disk, or it cannot be written to."
        }
        RunError::Failed(Failure::Model) => {
            "The model could not be loaded. Delete it on the Models page and download it again."
        }
        RunError::NotStarted => {
            "A part of the app is missing or was blocked. Install the app again."
        }
        _ => "This did not work, maybe because memory ran out. Close other programs and try again.",
    }
    .into()
}

/// Copies and makes sure that everything arrived.
pub fn copy(from: &Path, to: &Path) -> io::Result<()> {
    let bytes = fs::copy(from, to)?;
    let file = fs::File::options().write(true).open(to)?;
    file.sync_all()?;
    if file.metadata()?.len() != bytes || fs::metadata(from)?.len() != bytes {
        return Err(io::ErrorKind::WriteZero.into());
    }
    Ok(())
}

/// Only for the app's own copies. What cannot be deleted now goes at the next
/// start.
pub fn remove(dir: &Path) {
    if let Err(e) = fs::remove_dir_all(dir)
        && e.kind() != io::ErrorKind::NotFound
    {
        log::warn!("removing copies failed: {:?}", e.kind());
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// The start of a PNG file, which is all that the stand-in engine reads.
    pub fn png(width: u32) -> Vec<u8> {
        let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
        bytes.extend(width.to_be_bytes());
        bytes.extend(20u32.to_be_bytes());
        bytes
    }

    /// Built by `cargo test` from `examples/fake_upscale.rs`. How deep the test
    /// itself lies depends on the version of Cargo.
    pub fn stand_in() -> PathBuf {
        let test = std::env::current_exe().unwrap();
        let name = format!("examples/fake_upscale{}", std::env::consts::EXE_SUFFIX);
        let mut places = test.ancestors().map(|dir| dir.join(&name));
        places.find(|path| path.is_file()).unwrap()
    }

    pub fn options() -> Options {
        Options {
            model: ModelId::Fast,
            file: std::env::current_exe().unwrap(), // any file
            scale: 4,
            gpu: true,
            threads: 1,
        }
    }
}
