//! Speaks texts into WAV files, one after another, with one model that stays
//! loaded. See `unmetered-voice-protocol` for the messages. Running apart from the app means that a graphics driver
//! crash cannot take the app down, and that cancelling is simply ending this
//! process.

mod library;

use library::{Gpu, Model};
use std::{
    fs::File,
    io::{self, BufRead, Seek, SeekFrom, Write},
    sync::mpsc,
};
use unmetered_voice_protocol::{
    Event, Failure, Request, SAMPLE_RATE,
    wav::{cut, data_bytes, header},
};
use windows::{
    Win32::System::{
        LibraryLoader::{LOAD_LIBRARY_SEARCH_SYSTEM32, LoadLibraryExW},
        Power::{ES_CONTINUOUS, ES_SYSTEM_REQUIRED, SetThreadExecutionState},
    },
    core::w,
};

struct Loaded {
    model: Model,
    gpu: Option<String>,
}

fn main() {
    let (sender, lines) = mpsc::channel();
    std::thread::spawn(move || {
        for line in io::stdin().lock().lines().map_while(Result::ok) {
            let _ = sender.send(line);
        }
        // The app closed the pipe or ended itself.
        std::process::exit(0);
    });
    let mut loaded = None;
    for line in lines {
        let Ok(request) = serde_json::from_str::<Request>(&line) else {
            eprintln!("This program is started by Unmetered Voice.");
            std::process::exit(2);
        };
        // A long text must not be interrupted because nobody touches the PC. The
        // screen may turn off.
        keep_awake(true);
        let result = speak(&request, &mut loaded);
        keep_awake(false);
        match result {
            Ok(duration_ms) => send(&Event::Done { duration_ms }),
            Err(reason) => {
                send(&Event::Failed { reason });
                break;
            }
        }
    }
    // Skips the graphics driver's own cleanup, which has nothing left to save.
    std::process::exit(0);
}

fn keep_awake(on: bool) {
    let working = if on {
        ES_SYSTEM_REQUIRED
    } else {
        ES_CONTINUOUS
    };
    // SAFETY: only sets flags for this thread.
    unsafe { SetThreadExecutionState(ES_CONTINUOUS | working) };
}

fn speak(request: &Request, loaded: &mut Option<Loaded>) -> Result<u64, Failure> {
    let Loaded { model, gpu } = match loaded {
        Some(loaded) => loaded,
        None => loaded.insert(load(request)?),
    };
    model.set_voice(&request.voice)?;
    send(&Event::Started { gpu: gpu.clone() });
    let wav = match request.continue_at {
        Some(samples) => Wav::open(&request.output, samples),
        None => Wav::create(&request.output),
    };
    let mut wav = wav.map_err(|_| Failure::Disk)?;
    for (i, part) in request.parts.iter().enumerate() {
        let samples = model.say(&part.text)?;
        let pause = u64::from(part.pause_ms) * u64::from(SAMPLE_RATE) / 1000;
        wav.add(&samples, pause as usize)
            .map_err(|_| Failure::Disk)?;
        send(&Event::Progress {
            parts: i + 1,
            samples: wav.samples,
        });
    }
    wav.finish().map_err(|_| Failure::Disk)
}

fn load(request: &Request) -> Result<Loaded, Failure> {
    check_processor()?;
    std::fs::create_dir_all(&request.unpacked).map_err(|_| Failure::Disk)?;
    // audio.cpp has no other setting for where it unpacks a model.
    // SAFETY: the only other thread just waits for stdin.
    unsafe { std::env::set_var("TMP", &request.unpacked) };
    let gpu = request.gpu.then(find_gpu).transpose()?;
    if gpu.is_none() {
        // SAFETY: the only other thread just waits for stdin.
        unsafe { std::env::set_var("GGML_DISABLE_VULKAN", "1") };
    }
    let model = Model::load(
        &request.model,
        gpu.as_ref(),
        request.threads,
        &request.voice,
    )?;
    Ok(Loaded {
        model,
        gpu: gpu.map(|g| g.name),
    })
}

/// audio.cpp is compiled for these, and would crash without them.
fn check_processor() -> Result<(), Failure> {
    let supported = is_x86_feature_detected!("avx2")
        && is_x86_feature_detected!("fma")
        && is_x86_feature_detected!("f16c")
        && is_x86_feature_detected!("bmi2");
    if supported {
        Ok(())
    } else {
        Err(Failure::Processor)
    }
}

fn find_gpu() -> Result<Gpu, Failure> {
    // Linked so that it is loaded at the first use, which would crash if it
    // were missing. Only Windows' own folder counts.
    // SAFETY: a constant name.
    let vulkan = unsafe { LoadLibraryExW(w!("vulkan-1.dll"), None, LOAD_LIBRARY_SEARCH_SYSTEM32) };
    vulkan.map_err(|_| Failure::NoGpu)?;
    library::gpu().ok_or(Failure::NoGpu)
}

/// 16 bit, one channel.
struct Wav {
    file: File,
    samples: u64,
}

impl Wav {
    fn create(path: &std::path::Path) -> io::Result<Self> {
        let mut file = File::create(path)?;
        file.write_all(&header(0))?;
        Ok(Self { file, samples: 0 })
    }

    fn open(path: &std::path::Path, samples: u64) -> io::Result<Self> {
        cut(path, samples)?;
        let mut file = File::options().write(true).open(path)?;
        file.seek(SeekFrom::End(0))?;
        Ok(Self { file, samples })
    }

    fn add(&mut self, samples: &[f32], silence: usize) -> io::Result<()> {
        let sound = samples
            .iter()
            .map(|s| (s.clamp(-1.0, 1.0) * f32::from(i16::MAX)) as i16);
        let bytes: Vec<u8> = sound
            .chain(std::iter::repeat_n(0, silence))
            .flat_map(i16::to_le_bytes)
            .collect();
        self.file.write_all(&bytes)?;
        self.samples += (samples.len() + silence) as u64;
        self.file.seek(SeekFrom::Start(0))?;
        self.file.write_all(&header(data_bytes(self.samples)?))?;
        self.file.seek(SeekFrom::End(0)).map(drop)
    }

    fn finish(self) -> io::Result<u64> {
        self.file.sync_all()?;
        Ok(self.samples * 1000 / u64::from(SAMPLE_RATE))
    }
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
