//! Opens, enlarges and converts images. See `unmetered-upscale-protocol` for
//! the messages. Running apart from the app means that a damaged image or a
//! graphics driver crash cannot take the app down, and that cancelling is
//! simply ending this process.

mod enlarge;
mod network;
mod notes;
mod output;
mod picture;

use picture::Picture;
use std::{
    io::{self, BufRead, Write},
    path::Path,
};
use unmetered_upscale_protocol::{BEFORE, Event, Failure, Request};
use windows::Win32::System::Power::{ES_CONTINUOUS, ES_SYSTEM_REQUIRED, SetThreadExecutionState};

fn main() {
    let mut line = String::new();
    let _ = io::stdin().read_line(&mut line);
    let Ok(request) = serde_json::from_str::<Request>(&line) else {
        eprintln!("This program is started by Unmetered Upscaler.");
        std::process::exit(2);
    };
    std::thread::spawn(|| {
        let _ = io::stdin().lock().lines().map_while(Result::ok).count();
        // The app closed the pipe or ended itself.
        std::process::exit(0);
    });
    let result = match &request {
        Request::Open { image, folder } => open(image, folder),
        Request::Enlarge { .. } => {
            // Must not be interrupted because nobody touches the PC. The
            // screen may turn off. Ends with this process.
            // SAFETY: only sets flags for this thread.
            unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) };
            enlarge::enlarge(&request, send)
        }
        Request::Jpeg { image, output } => picture::write_jpeg(image, output),
    };
    send(match result {
        Ok((width, height, transparent)) => Event::Done {
            width,
            height,
            transparent,
        },
        Err(reason) => Event::Failed { reason },
    });
    // Skips the graphics driver's own cleanup, which has nothing left to save.
    std::process::exit(0);
}

fn open(image: &Path, folder: &Path) -> Result<(u32, u32, bool), Failure> {
    let picture = Picture::open(image)?;
    let Picture { width, height, .. } = picture;
    output::write_view(
        &folder.join(BEFORE),
        &picture.pixels,
        width,
        height,
        &picture.colors,
    )
    .map_err(|_| Failure::Disk)?;
    Ok((width, height, picture.transparent()))
}

fn send(event: Event) {
    let written = serde_json::to_string(&event)
        .map_err(io::Error::from)
        .and_then(|json| {
            let mut out = io::stdout().lock();
            writeln!(out, "{json}")?;
            out.flush()
        });
    if written.is_err() {
        std::process::exit(1); // the app is gone
    }
}
