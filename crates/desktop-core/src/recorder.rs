//! Records one sound source to a WAV file. Everything is written right away,
//! so a crash loses at most the last moment; `repair` makes such a file whole.

use serde::Serialize;
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, MutexGuard, PoisonError,
        atomic::{AtomicBool, AtomicU16, AtomicU64, Ordering::Relaxed},
        mpsc,
    },
    thread::{self, JoinHandle},
    time::Duration,
};

const HEADER_BYTES: u64 = 44;
const READ_EVERY: Duration = Duration::from_millis(20);
/// Anything quieter (about -50 dB) counts as a muted microphone.
const AUDIBLE: u16 = 100;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Problem {
    NoMicrophone,
    /// The microphone chosen in the settings is missing.
    NotConnected,
    Denied,
    Busy,
    /// Unplugged, turned off, or taken away by Windows.
    Lost,
    Disk,
    TooLong,
    Failed,
}

impl Problem {
    fn explain(self) -> &'static str {
        match self {
            Self::NoMicrophone => "No microphone was found. Connect one and try again.",
            Self::NotConnected => {
                "The microphone chosen in Settings is not connected. Connect it, or choose \
                 another one."
            }
            Self::Denied => {
                "Windows does not let this app use the microphone. Allow desktop apps in \
                 Windows Settings, under Privacy & security, Microphone."
            }
            Self::Busy => {
                "Another app is using the microphone exclusively. Close it and try again."
            }
            Self::Lost => "The microphone was disconnected.",
            Self::Disk => "The recording could not be written. The disk may be full.",
            Self::TooLong => "The recording reached its longest length.",
            Self::Failed => "The microphone stopped working.",
        }
    }
}

pub trait Source {
    /// The microphone's name, shown to the user.
    fn name(&self) -> String;
    /// Adds everything heard since the last call, without waiting for more.
    fn read(&mut self, out: &mut Vec<i16>) -> Result<(), Problem>;
}

#[derive(Serialize, Clone, Debug)]
pub struct Status {
    /// `None` when nothing is being recorded.
    pub recording: Option<Recording>,
    /// Why the last recording ended by itself.
    pub notice: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Recording {
    pub microphone: String,
    pub elapsed_ms: u64,
    /// Loudness since the last request, from 0 to 1.
    pub level: f32,
    /// False while there has been nothing but silence.
    pub heard: bool,
}

/// Cheap to clone; all clones share the same state.
#[derive(Clone)]
pub struct Recorder {
    /// In samples per second.
    rate: u32,
    max_samples: u64,
    state: Arc<Mutex<State>>,
}

#[derive(Default)]
struct State {
    active: Option<Active>,
    notice: Option<String>,
}

struct Active {
    microphone: String,
    live: Arc<Live>,
    /// Taken by whoever waits for the end.
    thread: Option<JoinHandle<()>>,
}

#[derive(Default)]
struct Live {
    stop: AtomicBool,
    samples: AtomicU64,
    peak: AtomicU16,
    heard: AtomicBool,
}

impl Recorder {
    /// `longest` stops forgotten recordings.
    pub fn new(rate: u32, longest: Duration) -> Self {
        Self {
            rate,
            max_samples: longest.as_secs() * u64::from(rate),
            state: Arc::default(),
        }
    }

    /// Starts recording into a new file. `finished` runs once the file is
    /// complete, with its length in milliseconds, or `None` when nothing was
    /// recorded and the file is gone.
    pub fn start(
        &self,
        path: PathBuf,
        open: impl FnOnce() -> Result<Box<dyn Source>, Problem> + Send + 'static,
        finished: impl FnOnce(Option<u64>) + Send + 'static,
    ) -> Result<(), String> {
        // Held until the thread is known, so it cannot end before that.
        let mut state = self.lock();
        if state.active.is_some() {
            return Err("A recording is already running.".into());
        }
        let live = Arc::new(Live::default());
        let (send, receive) = mpsc::channel();
        let thread = {
            let (this, live) = (self.clone(), live.clone());
            thread::Builder::new().name("record".into()).spawn(move || {
                let started = open().and_then(|source| Ok((source, create(&path, this.rate)?)));
                let (mut source, mut file) = match started {
                    Ok(started) => started,
                    Err(problem) => {
                        let _ = send.send(Err(problem));
                        return;
                    }
                };
                let _ = send.send(Ok(source.name()));
                let result = record(source.as_mut(), &mut file, &live, this.max_samples);
                drop((source, file));
                this.end(&path, result, finished);
            })
        }
        .map_err(|_| Problem::Failed.explain())?;
        let microphone = receive
            .recv()
            .unwrap_or(Err(Problem::Failed))
            .map_err(Problem::explain)?;
        state.notice = None;
        state.active = Some(Active {
            microphone,
            live,
            thread: Some(thread),
        });
        Ok(())
    }

    /// Returns when the recording is complete and `finished` has run.
    pub fn stop(&self) {
        let thread = self.lock().active.as_mut().and_then(|active| {
            active.live.stop.store(true, Relaxed);
            active.thread.take()
        });
        // Without the lock, which the thread needs for ending.
        if thread.is_some_and(|thread| thread.join().is_err()) {
            log::error!("the recording thread failed");
            self.lock().active = None;
        }
    }

    pub fn is_recording(&self) -> bool {
        self.lock().active.is_some()
    }

    pub fn status(&self) -> Status {
        let state = self.lock();
        Status {
            recording: state.active.as_ref().map(|active| Recording {
                microphone: active.microphone.clone(),
                elapsed_ms: duration_ms(active.live.samples.load(Relaxed), self.rate),
                level: loudness(active.live.peak.swap(0, Relaxed)),
                heard: active.live.heard.load(Relaxed),
            }),
            notice: state.notice.clone(),
        }
    }

    fn end(&self, path: &Path, result: Result<(), Problem>, finished: impl FnOnce(Option<u64>)) {
        let length = repair(path, self.rate).unwrap_or_else(|e| {
            log::error!("completing a recording failed: {:?}", e.kind());
            None
        });
        finished(length);
        let notice = match (result, length) {
            (Ok(()), Some(_)) => None,
            (Ok(()), None) => Some("Nothing was recorded.".to_owned()),
            (Err(problem), Some(_)) => Some(format!(
                "{} Everything up to then was kept.",
                problem.explain()
            )),
            (Err(problem), None) => Some(problem.explain().to_owned()),
        };
        // Last, so that the finished recording is listed by now.
        let mut state = self.lock();
        state.active = None;
        state.notice = notice;
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

fn record(
    source: &mut dyn Source,
    file: &mut File,
    live: &Live,
    max_samples: u64,
) -> Result<(), Problem> {
    let mut samples = Vec::new();
    loop {
        // Read once more after the request to stop, for the last words.
        let stop = live.stop.load(Relaxed);
        samples.clear();
        let result = source.read(&mut samples);
        if !samples.is_empty() {
            let bytes: Vec<u8> = samples.iter().flat_map(|s| s.to_le_bytes()).collect();
            file.write_all(&bytes).map_err(|e| {
                log::error!("writing a recording failed: {:?}", e.kind());
                Problem::Disk
            })?;
            let peak = samples.iter().map(|s| s.unsigned_abs()).max().unwrap_or(0);
            live.peak.fetch_max(peak, Relaxed);
            if peak >= AUDIBLE {
                live.heard.store(true, Relaxed);
            }
            live.samples.fetch_add(samples.len() as u64, Relaxed);
        }
        result?;
        if stop {
            return Ok(());
        }
        if live.samples.load(Relaxed) >= max_samples {
            return Err(Problem::TooLong);
        }
        thread::sleep(READ_EVERY);
    }
}

fn create(path: &Path, rate: u32) -> Result<File, Problem> {
    let create = || {
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)?;
        }
        let mut file = File::create_new(path)?;
        file.write_all(&header(0, rate))?;
        Ok(file)
    };
    create().map_err(|e: io::Error| {
        log::error!("creating a recording failed: {:?}", e.kind());
        Problem::Disk
    })
}

/// Writes the real length into a recording and returns it in milliseconds.
/// Deletes a recording without any sound data and returns `None`.
pub fn repair(path: &Path, rate: u32) -> io::Result<Option<u64>> {
    let mut file = OpenOptions::new().write(true).open(path)?;
    // A crash can leave half a sample at the end.
    let bytes = file.metadata()?.len().saturating_sub(HEADER_BYTES) & !1;
    if bytes == 0 {
        drop(file);
        fs::remove_file(path)?;
        return Ok(None);
    }
    file.seek(SeekFrom::Start(0))?;
    file.write_all(&header(u32::try_from(bytes).unwrap_or(u32::MAX - 36), rate))?;
    file.sync_all()?;
    Ok(Some(duration_ms(bytes / 2, rate)))
}

/// A WAV header for mono 16-bit sound.
fn header(data_bytes: u32, rate: u32) -> Vec<u8> {
    let mut header = Vec::with_capacity(HEADER_BYTES as usize);
    header.extend(b"RIFF");
    header.extend(data_bytes.saturating_add(36).to_le_bytes());
    header.extend(b"WAVEfmt ");
    header.extend(16u32.to_le_bytes());
    header.extend(1u16.to_le_bytes()); // PCM
    header.extend(1u16.to_le_bytes()); // channels
    header.extend(rate.to_le_bytes());
    header.extend((rate * 2).to_le_bytes());
    header.extend(2u16.to_le_bytes()); // bytes per sample
    header.extend(16u16.to_le_bytes());
    header.extend(b"data");
    header.extend(data_bytes.to_le_bytes());
    header
}

fn duration_ms(samples: u64, rate: u32) -> u64 {
    samples * 1000 / u64::from(rate)
}

/// Spreads -60 dB to 0 dB over 0 to 1, close to how loud it sounds.
fn loudness(peak: u16) -> f32 {
    if peak == 0 {
        return 0.0;
    }
    let decibels = 20.0 * (f32::from(peak) / 32768.0).log10();
    (decibels / 60.0 + 1.0).clamp(0.0, 1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: u32 = 16_000;

    fn recorder() -> Recorder {
        Recorder::new(RATE, Duration::from_secs(3600))
    }

    /// Delivers 100 ms per read, then maybe a problem.
    struct Tone {
        reads_left: Option<u32>,
        sample: i16,
    }
    impl Source for Tone {
        fn name(&self) -> String {
            "Test microphone".into()
        }
        fn read(&mut self, out: &mut Vec<i16>) -> Result<(), Problem> {
            if let Some(left) = &mut self.reads_left {
                *left = left.checked_sub(1).ok_or(Problem::Lost)?;
            }
            out.extend([self.sample; 1600]);
            Ok(())
        }
    }
    fn endless() -> Result<Box<dyn Source>, Problem> {
        Ok(Box::new(Tone {
            reads_left: None,
            sample: 8000,
        }))
    }

    fn start(
        recorder: &Recorder,
        path: &Path,
        open: fn() -> Result<Box<dyn Source>, Problem>,
    ) -> mpsc::Receiver<Option<u64>> {
        let (send, receive) = mpsc::channel();
        let finished = move |length| {
            let _ = send.send(length);
        };
        recorder.start(path.to_owned(), open, finished).unwrap();
        receive
    }

    #[test]
    fn a_recording_is_a_complete_wav_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("new/1.wav");
        let recorder = recorder();
        let finished = start(&recorder, &path, endless);
        let second = recorder.start(dir.path().join("2.wav"), endless, |_| {});
        assert!(second.is_err());
        thread::sleep(Duration::from_millis(100));
        let status = recorder.status().recording.unwrap();
        assert_eq!(status.microphone, "Test microphone");
        assert!(status.heard && status.level > 0.5 && status.elapsed_ms >= 100);

        recorder.stop();
        let length = finished.try_recv().unwrap().unwrap();
        assert!(!recorder.is_recording() && recorder.status().notice.is_none());
        let wav = fs::read(&path).unwrap();
        let data = wav.len() as u32 - 44;
        assert_eq!(wav[..44], header(data, RATE));
        assert_eq!(u64::from(data), length * 32);
        assert_eq!(wav[44..46], 8000i16.to_le_bytes());
        recorder.stop(); // does nothing
    }

    #[test]
    fn a_full_disk_ends_the_recording() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("1.wav");
        fs::write(&path, "").unwrap();
        // Refuses to be written, as a full disk does.
        let mut file = File::open(&path).unwrap();
        let mut source = endless().ok().unwrap();
        let result = record(source.as_mut(), &mut file, &Live::default(), u64::MAX);
        assert_eq!(result, Err(Problem::Disk));
    }

    #[test]
    fn a_lost_microphone_keeps_what_was_recorded() {
        let dir = tempfile::tempdir().unwrap();
        let recorder = recorder();
        let finished = start(&recorder, &dir.path().join("1.wav"), || {
            Ok(Box::new(Tone {
                reads_left: Some(2),
                sample: 0,
            }))
        });
        assert_eq!(finished.recv().unwrap(), Some(200));
        recorder.stop();
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while recorder.is_recording() {
            assert!(std::time::Instant::now() < deadline);
            thread::yield_now();
        }
        let notice = recorder.status().notice.unwrap();
        assert!(notice.contains("disconnected") && notice.contains("kept"));
        // A new recording starts without the old notice.
        let _finished = start(&recorder, &dir.path().join("2.wav"), endless);
        assert!(recorder.status().notice.is_none());
        recorder.stop();
    }

    #[test]
    fn a_microphone_that_cannot_start_leaves_nothing_behind() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("1.wav");
        let recorder = recorder();
        let error = recorder
            .start(path.clone(), || Err(Problem::Denied), |_| {})
            .unwrap_err();
        assert!(error.contains("Privacy"));
        assert!(!recorder.is_recording() && !path.exists());
    }

    #[test]
    fn interrupted_recordings_are_repaired() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("1.wav");
        let mut bytes = header(0, RATE);
        bytes.extend([7; 32_001]);
        fs::write(&path, &bytes).unwrap();
        assert_eq!(repair(&path, RATE).unwrap(), Some(1000));
        assert_eq!(fs::read(&path).unwrap()[..44], header(32_000, RATE));

        fs::write(&path, header(0, RATE)).unwrap();
        assert_eq!(repair(&path, RATE).unwrap(), None);
        assert!(!path.exists());
    }

    #[test]
    fn a_forgotten_recording_ends_by_itself() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("1.wav");
        let recorder = Recorder::new(RATE, Duration::from_secs(1));
        let finished = start(&recorder, &path, endless);
        assert_eq!(finished.recv().unwrap(), Some(1000));
    }

    #[test]
    fn loudness_stays_in_range() {
        assert_eq!(loudness(0), 0.0);
        assert_eq!(loudness(1), 0.0);
        assert_eq!(loudness(32768), 1.0);
        assert!((loudness(3277) - 0.667).abs() < 0.01);
    }
}
