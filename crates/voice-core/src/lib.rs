//! What Unmetered Voice does, independent of its window.

pub mod label;
pub mod models;
#[cfg(windows)]
pub mod mp3;
pub mod own;
mod parts;
pub mod speeches;
pub mod voices;

use std::{
    fs, io,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};
pub use unmetered_voice_protocol::{SAMPLE_RATE, wav};

/// Deleting what is already gone is fine.
fn remove(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

fn now_ms() -> u64 {
    let now = SystemTime::now().duration_since(UNIX_EPOCH);
    now.map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}
