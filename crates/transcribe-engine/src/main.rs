//! Transcribes one media file, or finds out who speaks in it, and exits. See `unmetered-transcribe-protocol`
//! for the messages. Running apart from the app means that a damaged file or
//! a graphics driver crash cannot take the app down, and that cancelling is
//! simply ending this process.

mod audio;
mod live;
mod media;
mod ogg;
mod resample;
mod speakers;
mod speech;

use audio::{Chunker, SAMPLE_RATE};
use std::{
    io::{self, BufRead, Write},
    sync::atomic::{AtomicBool, Ordering::Relaxed},
};
use unmetered_transcribe_protocol::{END_OF_SOUND, Event, Failure, Request, Task};
use windows::Win32::System::Power::{ES_CONTINUOUS, ES_SYSTEM_REQUIRED, SetThreadExecutionState};

/// A live recording is complete.
static ENDED: AtomicBool = AtomicBool::new(false);

fn main() {
    let mut line = String::new();
    let task = io::stdin()
        .lock()
        .read_line(&mut line)
        .ok()
        .and_then(|_| serde_json::from_str::<Task>(&line).ok());
    let Some(task) = task else {
        eprintln!("This program is started by Unmetered Transcribe.");
        std::process::exit(2);
    };
    std::thread::spawn(|| {
        // Ends when the app closes the pipe or ends itself.
        for line in io::stdin().lock().lines().map_while(Result::ok) {
            if line == END_OF_SOUND {
                ENDED.store(true, Relaxed);
            }
        }
        std::process::exit(0);
    });
    // A long file must not be interrupted because nobody touches the PC. The
    // screen may turn off. Ends with this process.
    // SAFETY: only sets flags for this thread.
    unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) };
    let result = match &task {
        Task::Speakers(request) => speakers::run(request),
        Task::Speech(request) => run(request),
    };
    let last = match result {
        Ok(()) => Event::Done,
        Err(reason) => Event::Failed { reason },
    };
    send(&last);
    // Skips the graphics driver's own cleanup, which has nothing left to save.
    std::process::exit(0);
}

fn run(request: &Request) -> Result<(), Failure> {
    speech::check_processor()?;
    if request.live {
        let mut speech = speech::Engine::load(request)?;
        started(&speech, None);
        return live::run(&request.media, &mut speech, &ENDED, request.preview);
    }
    // Before the model, so that an unusable file fails at once.
    let mut media = media::open(&request.media)?;
    let mut speech = speech::Engine::load(request)?;
    started(&speech, media.duration_ms());

    let mut chunks = Chunker::default();
    let mut damage = None;
    // What comes before a damaged place is still transcribed.
    while let Some(chunk) = chunks.next(|out| {
        media.read(out).unwrap_or_else(|reason| {
            damage = Some(reason);
            false
        })
    }) {
        let start_ms = media.start_ms() + chunk.start * 1000 / SAMPLE_RATE;
        speech.transcribe(chunk.samples, start_ms)?;
    }
    damage.map_or(Ok(()), Err)
}

fn started(speech: &speech::Engine, duration_ms: Option<u64>) {
    send(&Event::Started {
        gpu: speech.gpu().map(str::to_owned),
        duration_ms,
    });
}

fn send(event: &Event) {
    let written = serde_json::to_string(event)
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
