//! Texts made into sound, one at a time. Results are saved on this PC and stay
//! until the user deletes them. Long texts can be stopped and continued: what was
//! made is saved part by part.

use crate::{
    models::ModelId,
    now_ms,
    own::{Draft, OwnVoices},
    parts::{self, Piece},
    remove,
    voices::{self, Voice},
};
use serde::{Deserialize, Serialize};
use std::{
    cell::RefCell,
    fs,
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    thread,
    time::{Duration, Instant},
};
use unmetered_desktop_core::{
    process::{self, Canceller, Idle, RunError},
    store::write_atomic,
};
use unmetered_pronounce::{Accent, Pronouncer, Reading, write_out};
use unmetered_voice_protocol::{self as protocol, Event, Failure, Part, Request, SAMPLE_RATE, wav};

/// The format of saved results.
const VERSION: u32 = 1;
/// About nine hours of speech, or a novel. Even the slowest voice stays within
/// what a WAV file can hold.
pub const MAX_TEXT_CHARS: usize = 500_000;
const MAX_FILE_BYTES: u64 = 16 * 1024 * 1024;
/// How often the state of a long text is saved while it is made. A crash loses at
/// most this much.
const SAVE_EVERY: Duration = Duration::from_secs(10);
/// A corrected part.
const MAX_PIECE_CHARS: usize = 1000;
/// Before that, the time left is only a guess.
const ESTIMATE_AFTER: Duration = Duration::from_secs(8);
/// About two lines in the list.
const EXCERPT_CHARS: usize = 200;
pub const SPEEDS: std::ops::RangeInclusive<f32> = 0.5..=2.0;
const MAX_DIRECTIONS_CHARS: usize = 300;
const MAX_DESCRIPTION_CHARS: usize = 500;
const SAMPLE_TEXT: &str = "Hello! This is how I sound. I can read any text you give me.";
/// What a described voice says first. The cloning models imitate this, so it is
/// long enough and has different kinds of sentences.
const DESCRIBED_TEXT: &str = "Hello, it is good to meet you. Would you like to hear a story? On a \
     quiet morning, the old train left the station and slowly followed the river to the sea.";

/// A model stays loaded this long after its last use, so that the next speech
/// starts at once. Then its memory is free for other programs.
const KEEP: Duration = Duration::from_secs(5 * 60);

/// What the user chose. Each model uses only what it understands.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    /// The id of a voice.
    pub voice: String,
    /// One of the models that can speak in this voice.
    #[serde(default)]
    pub model: ModelId,
    #[serde(default = "normal_speed")]
    pub speed: f32,
    /// How to say it, in words.
    #[serde(default)]
    pub directions: String,
    /// A code such as "en". `None` lets the model decide.
    #[serde(default)]
    pub language: Option<String>,
    /// From 0 to 1.
    #[serde(default = "normal_emotion")]
    pub emotion: f32,
}

fn normal_speed() -> f32 {
    1.0
}

fn normal_emotion() -> f32 {
    0.5
}

impl Choice {
    /// Without any special wishes.
    pub fn plain(voice: &Voice, model: ModelId) -> Self {
        Self {
            voice: voice.id.to_string(),
            model,
            speed: normal_speed(),
            directions: String::new(),
            language: model.languages().contains(&"en").then(|| "en".into()),
            emotion: normal_emotion(),
        }
    }
}

/// Everything needed to say something.
#[derive(Clone, Debug)]
pub struct Options {
    pub voice: Voice,
    pub choice: Choice,
    /// The sound of an own voice, and the words in it if they are known.
    pub sample: Option<(PathBuf, Option<String>)>,
    /// Try the graphics card first.
    pub gpu: bool,
    pub model: PathBuf,
}

impl Options {
    /// Checks the choices and drops those the model does not understand.
    fn voice(&self) -> Result<protocol::Voice, String> {
        let choice = &self.choice;
        if !self.voice.models.contains(&choice.model) {
            return Err("This model cannot speak in this voice.".into());
        }
        let language = choice.language.clone();
        let known = choice.model.languages();
        if !known.is_empty() && language.as_ref().is_some_and(|l| !known.contains(&&**l)) {
            return Err("This model does not speak this language.".into());
        }
        let name = self.voice.id.to_string();
        let sample = || self.sample.clone().ok_or("This voice does not exist.");
        Ok(match choice.model {
            ModelId::Small if SPEEDS.contains(&choice.speed) => protocol::Voice::Small {
                name,
                speed: choice.speed,
            },
            ModelId::Small => return Err("This speed is not supported.".into()),
            ModelId::Expressive => {
                let directions = choice.directions.trim();
                if directions.chars().count() > MAX_DIRECTIONS_CHARS {
                    return Err(format!(
                        "The directions are too long. At most {MAX_DIRECTIONS_CHARS} characters \
                         are possible."
                    ));
                }
                protocol::Voice::Expressive {
                    name,
                    directions: directions.into(),
                    language,
                }
            }
            ModelId::Cloning | ModelId::CloningSmall => {
                let (sample, said) = sample()?;
                protocol::Voice::Cloned {
                    sample,
                    said,
                    language,
                }
            }
            ModelId::Languages if (0.0..=1.0).contains(&choice.emotion) => {
                protocol::Voice::ClonedLanguages {
                    sample: sample()?.0,
                    language: language.ok_or("Choose a language for this model.")?,
                    emotion: choice.emotion,
                }
            }
            ModelId::Languages => return Err("This strength is not supported.".into()),
            ModelId::Turbo => protocol::Voice::Turbo,
            ModelId::Description => return Err("This model only makes new voices.".into()),
        })
    }
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Running,
    /// Some of it is made, and the rest can follow.
    Stopped,
    Done,
    Failed,
}

/// One row of the list. The full text is requested separately.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Speech {
    /// Also the time it was made, in milliseconds since 1970.
    pub id: u64,
    pub excerpt: String,
    #[serde(flatten)]
    pub choice: Choice,
    /// Kept for when the voice is deleted.
    pub voice_name: String,
    pub status: Status,
    /// From 0 to 1. `None` until the voice is loaded.
    pub progress: Option<f32>,
    /// A guess, once there is enough to go by.
    pub remaining_ms: Option<u64>,
    /// What was made so far.
    pub duration_ms: u64,
    /// How many parts `pieces` has. None in results of earlier versions.
    pub pieces: usize,
    /// The graphics card that was used. `None` means the processor.
    pub gpu: Option<String>,
    /// The graphics card failed, so the processor took over.
    pub fell_back: bool,
    /// Parts of the text could not be read aloud.
    pub skipped: bool,
    /// An explanation for the user.
    pub message: Option<String>,
}

/// The model that takes up memory at the moment.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Loaded {
    pub model: ModelId,
    /// The graphics card that holds it. `None` means the processor.
    pub gpu: Option<String>,
    pub phase: Phase,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Loading,
    Working,
    /// Kept for the next speech.
    Ready,
}

/// An engine that still has its model.
struct Kept {
    engine: Idle,
    model: PathBuf,
    gpu: bool,
    since: Instant,
}

struct Entry {
    row: Speech,
    text: String,
    /// Those that were made come first. Empty in results of earlier versions.
    pieces: Vec<Piece>,
}

impl Entry {
    /// The samples made so far.
    fn samples(&self) -> u64 {
        let made = self.pieces.iter().map_while(|p| p.end);
        made.last().unwrap_or(0)
    }
}

/// A part of a text, for listening to it and making it again.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PieceRow {
    pub text: String,
    pub start_ms: u64,
    /// `None` until it was made.
    pub end_ms: Option<u64>,
}

/// A finished result on disk, next to its sound.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    version: u32,
    id: u64,
    text: String,
    #[serde(flatten)]
    choice: Choice,
    /// Missing in results of the first version.
    #[serde(default)]
    voice_name: Option<String>,
    duration_ms: u64,
    gpu: Option<String>,
    skipped: bool,
    /// Missing in results of the first version, which are always complete.
    #[serde(default)]
    pieces: Vec<Piece>,
}

/// Cheap to clone; all clones share the same state.
#[derive(Clone)]
pub struct Speeches {
    dirs: Arc<Dirs>,
    engine: Arc<Path>,
    state: Arc<Mutex<State>>,
    keep: Duration,
}

pub struct Dirs {
    /// Results.
    pub speeches: PathBuf,
    /// One short sentence per voice, made when first asked for.
    pub samples: PathBuf,
    /// What the engine unpacks from the models.
    pub unpacked: PathBuf,
}

#[derive(Default)]
struct State {
    /// Newest first.
    entries: Vec<Entry>,
    last_id: u64,
    /// The engine is in use: two at once could fill the memory.
    busy: bool,
    /// Stops what is being made.
    running: Option<Arc<Canceller>>,
    loaded: Option<Loaded>,
    /// Only while not busy.
    kept: Option<Kept>,
    /// A thread is waiting to free what is kept.
    watched: bool,
}

impl Speeches {
    /// Loads earlier results and removes what a crash left unfinished. Files
    /// that cannot be read are left alone and not listed.
    pub fn open(dirs: Dirs, engine: PathBuf) -> Self {
        let entries = load(&dirs.speeches);
        Self {
            engine: engine.into(),
            state: Arc::new(Mutex::new(State {
                last_id: entries.first().map_or(0, |e| e.row.id),
                entries,
                ..Default::default()
            })),
            dirs: dirs.into(),
            keep: KEEP,
        }
    }

    pub fn list(&self) -> Vec<Speech> {
        self.lock().entries.iter().map(|e| e.row.clone()).collect()
    }

    pub fn is_busy(&self) -> bool {
        self.lock().busy
    }

    pub fn loaded(&self) -> Option<Loaded> {
        self.lock().loaded.clone()
    }

    /// Frees the memory of a kept model. One in use stays.
    pub fn unload(&self) {
        let mut state = self.lock();
        if let Some(kept) = state.kept.take() {
            state.loaded = None;
            drop(state);
            drop(kept); // waits until the engine has ended
        }
    }

    pub fn text(&self, id: u64) -> Result<String, String> {
        let state = self.lock();
        let entry = state.entries.iter().find(|e| e.row.id == id);
        entry.map(|e| e.text.clone()).ok_or_else(gone)
    }

    /// The sound of a row, also of a stopped one.
    pub fn sound(&self, id: u64) -> Option<PathBuf> {
        let state = self.lock();
        let made = |e: &&Entry| {
            e.row.id == id
                && match e.row.status {
                    Status::Done => true,
                    Status::Stopped => e.row.duration_ms > 0,
                    Status::Running | Status::Failed => false,
                }
        };
        let found = state.entries.iter().find(made);
        found.map(|_| self.file(id, "wav"))
    }

    pub fn pieces(&self, id: u64) -> Result<Vec<PieceRow>, String> {
        let state = self.lock();
        let entry = state.entries.iter().find(|e| e.row.id == id);
        let entry = entry.ok_or_else(gone)?;
        let mut start_ms = 0;
        let rows = entry.pieces.iter().map(|p| {
            let end_ms = p.end.map(to_ms);
            let start = start_ms;
            start_ms = end_ms.unwrap_or(start);
            PieceRow {
                text: entry.text[p.range()].into(),
                start_ms: start,
                end_ms,
            }
        });
        Ok(rows.collect())
    }

    /// Starts in the background; follow it with `list`.
    pub fn speak(&self, text: String, options: Options) -> Result<(), String> {
        if text.trim().is_empty() {
            return Err("There is no text to speak.".into());
        }
        if text.chars().count() > MAX_TEXT_CHARS {
            return Err(format!(
                "This text is too long. At most {MAX_TEXT_CHARS} characters can be spoken at once."
            ));
        }
        options.voice()?;
        let mut state = self.claim()?;
        let id = now_ms().max(state.last_id + 1);
        let row = Speech {
            id,
            excerpt: excerpt(&text),
            choice: options.choice.clone(),
            voice_name: options.voice.name.to_string(),
            status: Status::Running,
            progress: None,
            remaining_ms: None,
            duration_ms: 0,
            pieces: 0,
            gpu: None,
            fell_back: false,
            skipped: false,
            message: None,
        };
        self.start(&mut state, id, options)?;
        state.last_id = id;
        let pieces = Vec::new();
        state.entries.insert(0, Entry { row, text, pieces });
        Ok(())
    }

    /// Makes the rest of a stopped one, in the background.
    pub fn resume(&self, id: u64, options: Options) -> Result<(), String> {
        options.voice()?;
        let mut state = self.claim()?;
        let at = state.entries.iter().position(|e| e.row.id == id);
        let at = at.ok_or_else(gone)?;
        if state.entries[at].row.status != Status::Stopped {
            return Err("This speech is already complete.".into());
        }
        self.start(&mut state, id, options)?;
        let row = &mut state.entries[at].row;
        row.status = Status::Running;
        row.progress = None;
        row.message = None;
        Ok(())
    }

    fn start(&self, state: &mut State, id: u64, options: Options) -> Result<(), String> {
        let canceller = Arc::new(Canceller::default());
        let (this, stop) = (self.clone(), canceller.clone());
        // It waits for the state before it looks for the row.
        thread::Builder::new()
            .name("speech".into())
            .spawn(move || this.work(id, &options, &stop))
            .map_err(|_| "The PC is low on memory. Close other programs and try again.")?;
        state.busy = true;
        state.running = Some(canceller);
        Ok(())
    }

    /// Stops making a speech. What was made stays and can be continued.
    pub fn stop(&self, id: u64) {
        let state = self.lock();
        let running = |e: &Entry| e.row.id == id && e.row.status == Status::Running;
        if let Some(canceller) = &state.running
            && state.entries.iter().any(running)
        {
            canceller.cancel();
        }
    }

    /// Removes a row with its sound. One that is still being made is stopped.
    pub fn delete(&self, id: u64) -> Result<(), String> {
        let mut state = self.lock();
        let at = state.entries.iter().position(|e| e.row.id == id);
        let at = at.ok_or_else(gone)?;
        match state.entries[at].row.status {
            // The worker cleans up.
            Status::Running => {
                if let Some(canceller) = &state.running {
                    canceller.cancel();
                }
            }
            Status::Failed => {}
            Status::Done | Status::Stopped => {
                // The sound first: without it the rest is not listed again.
                for extension in ["wav", "json"] {
                    remove(&self.file(id, extension)).map_err(|e| {
                        log::error!("deleting a result failed: {:?}", e.kind());
                        "The sound could not be deleted. Another program may be using it."
                    })?;
                }
            }
        }
        state.entries.remove(at);
        Ok(())
    }

    /// A short sentence in a voice. Takes a few seconds the first time.
    pub fn sample(&self, options: &Options) -> Result<PathBuf, String> {
        let path = self.sample_file(&options.voice);
        if path.is_file() {
            return Ok(path);
        }
        let job = Job {
            id: options.choice.model,
            model: &options.model,
            gpu: options.gpu,
            voice: options.voice()?,
            output: &path,
        };
        self.claim()?.busy = true;
        let result = Reader::new(options, SAMPLE_TEXT)
            .read_all(SAMPLE_TEXT)
            .and_then(|parts| self.make(job, parts, &Canceller::default()));
        self.release();
        result.map(|_| path).map_err(|e| explain(e).into())
    }

    /// Makes a new voice from words. Takes some seconds, and is different each
    /// time.
    pub fn describe(
        &self,
        description: &str,
        model: &Path,
        gpu: bool,
        voices: &OwnVoices,
    ) -> Result<Draft, String> {
        let description = description.split_whitespace().collect::<Vec<_>>().join(" ");
        let length = description.chars().count();
        if length == 0 || length > MAX_DESCRIPTION_CHARS {
            return Err(format!(
                "A description needs 1 to {MAX_DESCRIPTION_CHARS} characters."
            ));
        }
        let canceller = Arc::new(Canceller::default());
        {
            let mut state = self.claim()?;
            state.busy = true;
            state.running = Some(canceller.clone());
        }
        let made = voices
            .new_draft()
            .map_err(|_| DISK)
            .and_then(|(id, output)| {
                let job = Job {
                    id: ModelId::Description,
                    model,
                    gpu,
                    voice: protocol::Voice::Described {
                        description: description.clone(),
                    },
                    output: &output,
                };
                // In one piece, so that it is one voice.
                let parts = vec![Part {
                    text: DESCRIBED_TEXT.into(),
                    pause_ms: 0,
                }];
                let duration_ms = self.make(job, parts, &canceller)?;
                Ok(voices.add_described(id, duration_ms, &description, DESCRIBED_TEXT))
            });
        self.release();
        made.map_err(|e| {
            if e != RunError::Cancelled {
                log::error!("making a voice failed: {e:?}");
            }
            explain(e).into()
        })
    }

    /// Stops `describe` and `redo`.
    pub fn cancel_making(&self) {
        let state = self.lock();
        let speaking = state
            .entries
            .iter()
            .any(|e| e.row.status == Status::Running);
        if let Some(canceller) = state.running.as_ref().filter(|_| !speaking) {
            canceller.cancel();
        }
    }

    /// Fails while something is being made. What was just cancelled needs a
    /// moment to end, which is waited for.
    fn claim(&self) -> Result<MutexGuard<'_, State>, String> {
        for _ in 0..250 {
            let state = self.lock();
            if !state.busy {
                return Ok(state);
            }
            if state.running.as_ref().is_none_or(|c| !c.is_cancelled()) {
                break;
            }
            drop(state);
            thread::sleep(Duration::from_millis(20));
        }
        Err("Something else is still being made. Wait until it is done or stop it.".into())
    }

    fn release(&self) {
        let mut state = self.lock();
        state.busy = false;
        state.running = None;
    }

    /// Where the sample of a voice is, once it was made.
    pub fn sample_file(&self, voice: &Voice) -> PathBuf {
        self.dirs.samples.join(format!("{}.wav", voice.id))
    }

    /// Forgets what was unpacked from the models, when one was deleted.
    pub fn forget_unpacked(&self) {
        if !self.is_busy() {
            let _ = fs::remove_dir_all(&self.dirs.unpacked);
        }
    }

    fn work(&self, id: u64, options: &Options, canceller: &Canceller) {
        self.make_and_close(id, options, canceller);
        // Only now, so that nobody sees it as complete before it is on the disk.
        self.lock().busy = false;
    }

    fn make_and_close(&self, id: u64, options: &Options, canceller: &Canceller) {
        let result = self.make_rest(id, options, canceller);
        if let Err(e) = &result
            && *e != RunError::Cancelled
        {
            log::error!("making speech failed: {e:?}");
        }
        let sound = self.file(id, "wav");
        let mut state = self.lock();
        state.running = None;
        let Some(at) = state.entries.iter().position(|e| e.row.id == id) else {
            // Deleted meanwhile, perhaps just after it was finished.
            let _ = remove(&sound);
            let _ = remove(&self.file(id, "json"));
            return;
        };
        let entry = &mut state.entries[at];
        entry.row.remaining_ms = None;
        let Err(error) = result else {
            entry.row.status = Status::Done;
            return;
        };
        let cancelled = error == RunError::Cancelled;
        let made = entry.samples();
        if made > 0 && entry.pieces.iter().all(|p| p.end.is_some()) {
            // Stopped in the moment after the last part.
            entry.row.status = Status::Done;
            drop(state);
            self.save_or_log(id);
            return;
        }
        if made == 0 {
            let _ = remove(&sound);
            let _ = remove(&self.file(id, "json"));
            if cancelled {
                state.entries.remove(at);
            } else {
                entry.row.status = Status::Failed;
                entry.row.message = Some(explain(error).into());
            }
            return;
        }
        entry.row.status = Status::Stopped;
        entry.row.message = (!cancelled).then(|| explain(error).into());
        // The engine may have ended in the middle of writing.
        if let Err(e) = wav::cut(&sound, made) {
            log::error!("closing a sound failed: {:?}", e.kind());
        }
        drop(state);
        self.save_or_log(id);
    }

    fn change(&self, id: u64, change: impl FnOnce(&mut Entry)) {
        let mut state = self.lock();
        if let Some(entry) = state.entries.iter_mut().find(|e| e.row.id == id) {
            change(entry);
        }
    }

    /// Makes the parts that are still missing.
    fn make_rest(
        &self,
        id: u64,
        options: &Options,
        canceller: &Canceller,
    ) -> Result<(), RunError<Problem>> {
        let Some((text, mut pieces)) = ({
            let state = self.lock();
            let entry = state.entries.iter().find(|e| e.row.id == id);
            entry.map(|e| (e.text.clone(), e.pieces.clone()))
        }) else {
            return Err(RunError::Cancelled); // deleted meanwhile
        };
        let mut reader = Reader::new(options, &text);
        if pieces.is_empty() {
            pieces = parts::split(&text);
        }
        // What the engine is to say for each piece. Those without anything to
        // say are left out.
        let mut spoken = Vec::new();
        pieces.retain(|piece| {
            let parts = match piece.end {
                Some(_) => Vec::new(),
                None => reader.read(&text[piece.range()], piece.pause_ms),
            };
            let keep = piece.end.is_some() || !parts.is_empty();
            if keep {
                spoken.push(parts);
            }
            keep
        });
        if pieces.is_empty() {
            return Err(RunError::Failed(reader.nothing()));
        }
        self.change(id, |entry| {
            entry.row.pieces = pieces.len();
            entry.row.skipped |= reader.skipped;
            entry.pieces = pieces;
        });
        fs::create_dir_all(&self.dirs.speeches).map_err(|_| DISK)?;
        // Before the sound, which would not be found without it.
        self.save(id).map_err(disk)?;

        let output = self.file(id, "wav");
        let voice = options.voice().map_err(|_| RunError::NotStarted)?; // checked before
        // After each part of the request: how many pieces are complete.
        let complete = RefCell::new(Vec::new());
        let request = || {
            let state = self.lock();
            let entry = state.entries.iter().find(|e| e.row.id == id);
            let made = entry.map_or(0, |e| e.pieces.iter().filter(|p| p.end.is_some()).count());
            let mut complete = complete.borrow_mut();
            complete.clear();
            for (i, parts) in spoken.iter().enumerate().skip(made) {
                complete
                    .extend((1..=parts.len()).map(|n| if n == parts.len() { i + 1 } else { i }));
            }
            Work {
                id: options.choice.model,
                request: Request {
                    model: options.model.clone(),
                    unpacked: self.dirs.unpacked.clone(),
                    output: output.clone(),
                    continue_at: entry.map(Entry::samples).filter(|made| *made > 0),
                    voice: voice.clone(),
                    parts: spoken[made..].concat(),
                    gpu: options.gpu,
                    threads: threads(),
                },
            }
        };
        let mut saved = Instant::now();
        let mut begun = None;
        self.run(request, canceller, |step| match step {
            Step::Attempt { fell_back } => self.change(id, |entry| {
                entry.row.progress = None;
                entry.row.remaining_ms = None;
                entry.row.fell_back = fell_back;
            }),
            Step::Started(gpu) => self.change(id, |entry| {
                let made = entry.pieces.iter().rfind(|p| p.end.is_some());
                let at = made.map_or(0, |p| p.to);
                begun = Some((Instant::now(), at));
                entry.row.progress = Some(at as f32 / text.len() as f32);
                entry.row.gpu = gpu;
            }),
            Step::Progress { parts, samples } => {
                let complete = complete.borrow().get(parts - 1).copied().unwrap_or(0);
                self.change(id, |entry| {
                    let Some(piece) = complete
                        .checked_sub(1)
                        .and_then(|last| entry.pieces.get_mut(last))
                        .filter(|piece| piece.end.is_none())
                    else {
                        return; // in the middle of a piece
                    };
                    piece.end = Some(samples);
                    let at = piece.to;
                    entry.row.progress = Some(at as f32 / text.len() as f32);
                    entry.row.duration_ms = to_ms(samples);
                    if let Some((time, from)) = begun
                        && time.elapsed() > ESTIMATE_AFTER
                        && at > from
                    {
                        let each = time.elapsed().as_secs_f64() / (at - from) as f64;
                        let left = each * (text.len() - at) as f64;
                        entry.row.remaining_ms = Some((left * 1000.0) as u64);
                    }
                });
                if saved.elapsed() > SAVE_EVERY {
                    self.save_or_log(id);
                    saved = Instant::now();
                }
            }
        })?;
        self.save(id).map_err(disk)
    }

    /// Makes one part again, perhaps with other words. Blocks until it is done;
    /// the rest of the sound stays as it was.
    pub fn redo(&self, id: u64, piece: usize, text: &str, options: &Options) -> Result<(), String> {
        let voice = options.voice()?;
        let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
        if text.chars().count() > MAX_PIECE_CHARS {
            return Err(format!(
                "This part is too long. At most {MAX_PIECE_CHARS} characters are possible."
            ));
        }
        let canceller = Arc::new(Canceller::default());
        let pause_ms = {
            let mut state = self.claim()?;
            let entry = state.entries.iter().find(|e| e.row.id == id);
            let found = entry.ok_or_else(gone)?.pieces.get(piece);
            let found = found.filter(|p| p.end.is_some());
            let pause_ms = found.ok_or("This part is not made yet.")?.pause_ms;
            state.busy = true;
            state.running = Some(canceller.clone());
            pause_ms
        };
        let output = self.file(id, "redo");
        let made = Reader::new(options, &text)
            .read_all(&text)
            .and_then(|mut parts| {
                if let Some(last) = parts.last_mut() {
                    last.pause_ms = pause_ms;
                }
                let job = Job {
                    id: options.choice.model,
                    model: &options.model,
                    gpu: options.gpu,
                    voice,
                    output: &output,
                };
                self.make(job, parts, &canceller)
            })
            .and_then(|_| self.replace(id, piece, &text, &output).map_err(disk));
        let _ = remove(&output);
        self.release();
        made.map_err(|e| {
            if e != RunError::Cancelled {
                log::error!("making a part again failed: {e:?}");
            }
            explain(e).into()
        })
    }

    /// Puts a new sound and new words in the place of a piece.
    fn replace(&self, id: u64, piece: usize, words: &str, new: &Path) -> io::Result<()> {
        let sound = self.file(id, "wav");
        let (start, end, total) = {
            let state = self.lock();
            let entry = state.entries.iter().find(|e| e.row.id == id);
            let Some(entry) = entry else {
                return Ok(()); // deleted meanwhile
            };
            let end_of = |i: usize| entry.pieces.get(i).and_then(|p| p.end);
            let start = piece.checked_sub(1).and_then(end_of).unwrap_or(0);
            (start, end_of(piece).unwrap_or(start), entry.samples())
        };
        let added = wav::samples(new)?;
        let joined = self.file(id, "joined");
        let result = splice(&sound, new, &joined, start..end, total)
            .and_then(|()| fs::rename(&joined, &sound));
        if result.is_err() {
            let _ = remove(&joined);
        }
        result?;
        self.change(id, |entry| {
            let old = entry.pieces[piece].range();
            entry.text.replace_range(old.clone(), words);
            entry.pieces[piece].to = old.start + words.len();
            entry.pieces[piece].end = Some(start + added);
            for later in &mut entry.pieces[piece + 1..] {
                later.from = later.from - old.len() + words.len();
                later.to = later.to - old.len() + words.len();
                later.end = later.end.map(|e| e - end + start + added);
            }
            entry.row.excerpt = excerpt(&entry.text);
            entry.row.duration_ms = to_ms(entry.samples());
        });
        self.save(id)
    }

    /// Blocks until a short sound is complete and returns its length. The file
    /// exists only then.
    fn make(
        &self,
        job: Job,
        parts: Vec<Part>,
        canceller: &Canceller,
    ) -> Result<u64, RunError<Problem>> {
        let Job { output, .. } = job;
        let unfinished = output.with_extension("part");
        fs::create_dir_all(output.parent().unwrap_or(output)).map_err(|_| DISK)?;
        let request = || Work {
            id: job.id,
            request: Request {
                model: job.model.into(),
                unpacked: self.dirs.unpacked.clone(),
                output: unfinished.clone(),
                continue_at: None,
                voice: job.voice.clone(),
                parts: parts.clone(),
                gpu: job.gpu,
                threads: threads(),
            },
        };
        let result = self
            .run(request, canceller, |_| ())
            .and_then(|duration_ms| {
                fs::rename(&unfinished, output).map_err(|_| DISK)?;
                Ok(duration_ms)
            });
        if result.is_err() {
            let _ = remove(&unfinished);
        }
        result
    }

    /// Runs the engine until it has done what `next` asks for, which is asked
    /// again after a failure.
    fn run(
        &self,
        next: impl Fn() -> Work,
        canceller: &Canceller,
        mut on_step: impl FnMut(Step),
    ) -> Result<u64, RunError<Problem>> {
        let mut fell_back = false;
        let Work { id, mut request } = next();
        let gpu = request.gpu;
        let mut kept = self.take_kept(&request);
        let (result, engine) = loop {
            let was_kept = kept.is_some();
            on_step(Step::Attempt { fell_back });
            self.show(id, None, Phase::Loading);
            let on_event = |event| {
                match event {
                    Event::Started { gpu } => {
                        self.show(id, gpu.clone(), Phase::Working);
                        on_step(Step::Started(gpu));
                    }
                    Event::Progress { parts, samples } => {
                        on_step(Step::Progress { parts, samples });
                    }
                    Event::Done { duration_ms } => return Some(Ok(duration_ms)),
                    Event::Failed { reason } => return Some(Err(Problem::Engine(reason))),
                }
                None
            };
            let result = match kept.take() {
                Some(kept) => process::run_again(kept.engine, &request, canceller, on_event),
                None => process::run_and_keep(&self.engine, &request, canceller, on_event),
            };
            let error = match result {
                Ok((duration_ms, engine)) => break (Ok(duration_ms), Some(engine)),
                Err(e) => e,
            };
            let engine_problem = match error {
                RunError::Crashed => true,
                RunError::Failed(Problem::Engine(reason)) => reason.depends_on_gpu(),
                _ => false,
            };
            let before = std::mem::replace(&mut request, next().request);
            if request.parts.is_empty() {
                break (Err(error), None); // all of it is made
            }
            if engine_problem && (was_kept || request.parts.len() < before.parts.len()) {
                // For example, the PC slept or the memory was full for a moment.
                log::warn!("the engine failed ({error:?}); starting it again");
                request.gpu = before.gpu;
            } else if engine_problem && before.gpu {
                log::warn!("the graphics card failed ({error:?}); using the processor");
                request.gpu = false;
                fell_back = true;
            } else {
                break (Err(error), None);
            }
        };
        // After a failure of the graphics card, the next speech tries it again.
        let keep = request.gpu == gpu && !canceller.is_cancelled();
        self.keep(engine.filter(|_| keep), &request);
        result
    }

    /// The kept engine if it fits. Another one ends first, as two models may
    /// not fit into the memory.
    fn take_kept(&self, request: &Request) -> Option<Kept> {
        let kept = self.lock().kept.take();
        kept.filter(|k| k.model == request.model && k.gpu == request.gpu)
    }

    fn show(&self, model: ModelId, gpu: Option<String>, phase: Phase) {
        self.lock().loaded = Some(Loaded { model, gpu, phase });
    }

    fn keep(&self, engine: Option<Idle>, request: &Request) {
        let mut state = self.lock();
        let Some(engine) = engine else {
            state.loaded = None;
            return;
        };
        if let Some(loaded) = &mut state.loaded {
            loaded.phase = Phase::Ready;
        }
        state.kept = Some(Kept {
            engine,
            model: request.model.clone(),
            gpu: request.gpu,
            since: Instant::now(),
        });
        if !state.watched {
            let this = self.clone();
            let watch = thread::Builder::new().name("keep".into());
            // Without it, the model is freed when the app closes.
            state.watched = watch.spawn(move || this.watch()).is_ok();
        }
    }

    /// Frees a kept model once it was not used for a while.
    fn watch(&self) {
        loop {
            let mut state = self.lock();
            let left = match &state.kept {
                Some(kept) => self.keep.saturating_sub(kept.since.elapsed()),
                None if state.busy => self.keep,
                None => {
                    state.watched = false;
                    return;
                }
            };
            if left.is_zero() {
                state.watched = false;
                drop(state);
                self.unload();
                return;
            }
            drop(state);
            thread::sleep(left);
        }
    }

    /// Not being able to save a state in between does not matter yet.
    fn save_or_log(&self, id: u64) {
        if let Err(e) = self.save(id) {
            log::error!("saving a result failed: {:?}", e.kind());
        }
    }

    fn save(&self, id: u64) -> io::Result<()> {
        let saved = {
            let state = self.lock();
            let Some(entry) = state.entries.iter().find(|e| e.row.id == id) else {
                return Ok(()); // deleted meanwhile
            };
            let row = entry.row.clone();
            Saved {
                version: VERSION,
                id,
                text: entry.text.clone(),
                choice: row.choice,
                voice_name: Some(row.voice_name),
                duration_ms: row.duration_ms,
                gpu: row.gpu,
                skipped: row.skipped,
                pieces: entry.pieces.clone(),
            }
        };
        write_atomic(&self.file(id, "json"), &serde_json::to_vec(&saved)?)
    }

    fn file(&self, id: u64, extension: &str) -> PathBuf {
        self.dirs.speeches.join(format!("{id}.{extension}"))
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

enum Step {
    Attempt {
        fell_back: bool,
    },
    Started(Option<String>),
    /// This many parts of the request, and samples in the file.
    Progress {
        parts: usize,
        samples: u64,
    },
}

/// A request and the model it is for.
struct Work {
    id: ModelId,
    request: Request,
}

/// A short sound that the engine is to make.
struct Job<'a> {
    id: ModelId,
    model: &'a Path,
    gpu: bool,
    voice: protocol::Voice,
    output: &'a Path,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Problem {
    /// Only symbols.
    NothingToSay,
    /// Only symbols or an unsupported script, for a voice that reads English.
    NothingEnglish,
    Engine(Failure),
}

const DISK: RunError<Problem> = RunError::Failed(Problem::Engine(Failure::Disk));

fn disk(error: io::Error) -> RunError<Problem> {
    log::error!("saving a result failed: {:?}", error.kind());
    DISK
}

fn to_ms(samples: u64) -> u64 {
    samples * 1000 / u64::from(SAMPLE_RATE)
}

/// Copies a sound to a new file, with another one in place of `range`.
fn splice(
    sound: &Path,
    new: &Path,
    to: &Path,
    range: std::ops::Range<u64>,
    total: u64,
) -> io::Result<()> {
    let length = total - (range.end - range.start) + wav::samples(new)?;
    let mut out = io::BufWriter::new(fs::File::create(to)?);
    out.write_all(&wav::header(wav::data_bytes(length)?))?;
    let mut copy = |from: &Path, range: std::ops::Range<u64>| {
        let bytes = |samples: u64| samples * u64::from(wav::SAMPLE_BYTES);
        let mut file = fs::File::open(from)?;
        file.seek(SeekFrom::Start(
            u64::from(wav::HEADER_BYTES) + bytes(range.start),
        ))?;
        let wanted = bytes(range.end - range.start);
        let copied = io::copy(&mut file.take(wanted), &mut out)?;
        if copied == wanted {
            Ok(())
        } else {
            Err(io::Error::from(io::ErrorKind::UnexpectedEof))
        }
    };
    copy(sound, 0..range.start)?;
    copy(new, 0..wav::samples(new)?)?;
    copy(sound, range.end..total)?;
    out.into_inner()?.sync_all()
}

/// For when the language is not chosen. Short words that other languages do not
/// have are a good sign.
fn looks_english(text: &str) -> bool {
    const COMMON: [&str; 10] = [
        "the", "and", "of", "to", "that", "with", "you", "this", "are", "have",
    ];
    let words = text
        .split(|c: char| !c.is_alphabetic())
        .filter(|w| !w.is_empty());
    let (mut all, mut found) = (0, 0);
    for word in words.take(5000) {
        all += 1;
        found += usize::from(COMMON.iter().any(|c| c.eq_ignore_ascii_case(word)));
    }
    found * 20 >= all && found > 0
}

/// Prepares texts the way the model wants them.
struct Reader {
    /// Only for the small model, which gets sounds instead of letters.
    pronouncer: Option<Pronouncer>,
    /// The large models misread prices and dates, so they get words. Only
    /// English ones are known.
    numbers: bool,
    /// Something had to be left out.
    skipped: bool,
}

impl Reader {
    /// Decides by the whole text what language it is in.
    fn new(options: &Options, text: &str) -> Self {
        let small = options.choice.model == ModelId::Small;
        let only_english = options.choice.model.languages().is_empty();
        let numbers = match options.choice.language.as_deref() {
            Some(language) if !only_english => language == "en",
            None if !only_english => looks_english(text),
            _ => true,
        };
        Self {
            pronouncer: small.then(|| Pronouncer::new(options.voice.accent())),
            numbers,
            skipped: false,
        }
    }

    /// Empty if there is nothing to say.
    fn read(&mut self, text: &str, pause_ms: u32) -> Vec<Part> {
        let Some(pronouncer) = &self.pronouncer else {
            let text = if self.numbers {
                write_out(text, Accent::American)
            } else {
                text.into()
            };
            return vec![Part { text, pause_ms }];
        };
        let Reading { parts, skipped } = pronouncer.read(text);
        self.skipped |= skipped;
        let parts = parts.into_iter().map(|p| Part {
            text: p.sounds,
            pause_ms: p.pause_ms,
        });
        let mut parts: Vec<_> = parts.collect();
        if let Some(last) = parts.last_mut() {
            // This voice makes its own short pause after a sentence.
            let paragraph = pause_ms >= parts::AFTER_PARAGRAPH_MS;
            last.pause_ms = if paragraph { pause_ms } else { 0 };
        }
        parts
    }

    fn read_all(mut self, text: &str) -> Result<Vec<Part>, RunError<Problem>> {
        let pieces = parts::split(text);
        let parts = pieces
            .iter()
            .flat_map(|p| self.read(&text[p.range()], p.pause_ms));
        let parts: Vec<_> = parts.collect();
        if parts.is_empty() {
            return Err(RunError::Failed(self.nothing()));
        }
        Ok(parts)
    }

    fn nothing(&self) -> Problem {
        if self.pronouncer.is_some() {
            Problem::NothingEnglish
        } else {
            Problem::NothingToSay
        }
    }
}

fn explain(error: RunError<Problem>) -> &'static str {
    match error {
        RunError::Cancelled => "Cancelled.",
        RunError::NotStarted => {
            "The speech engine could not start. Security software may have blocked it. If \
             this keeps happening, install the app again."
        }
        RunError::Crashed | RunError::Failed(Problem::Engine(Failure::Engine)) => {
            "The speech engine stopped unexpectedly. The PC may be low on memory: close other \
             programs and try again."
        }
        RunError::Failed(Problem::NothingToSay) => "There is nothing to say in this text.",
        RunError::Failed(Problem::NothingEnglish) => {
            "There is nothing to say in this text. This voice reads English."
        }
        RunError::Failed(Problem::Engine(Failure::Model)) => {
            "The model could not be loaded. Delete it on the Models page and download it again."
        }
        RunError::Failed(Problem::Engine(Failure::Sample)) => {
            "The sample of this voice could not be read. Delete the voice and make it again."
        }
        RunError::Failed(Problem::Engine(Failure::Processor)) => {
            "This PC's processor is too old for the speech engine."
        }
        RunError::Failed(Problem::Engine(Failure::NoGpu)) => "The graphics card cannot be used.",
        RunError::Failed(Problem::Engine(Failure::Disk)) => {
            "The sound could not be saved. Check that the disk is not full."
        }
    }
}

fn load(dir: &Path) -> Vec<Entry> {
    let Ok(files) = fs::read_dir(dir) else {
        return Vec::new(); // nothing was made yet
    };
    let mut entries = Vec::new();
    for path in files.filter_map(|f| Some(f.ok()?.path())) {
        let name = path.file_stem().and_then(|n| n.to_str());
        if name.is_none_or(|n| n.parse::<u64>().is_err()) {
            continue; // not made by this app
        }
        match path.extension().and_then(|e| e.to_str()) {
            // The app ended while it was being made.
            Some("part" | "redo" | "joined") => _ = remove(&path),
            Some("wav") if !path.with_extension("json").exists() => _ = remove(&path),
            Some("json") => match read_saved(&path) {
                Some(mut entry) => {
                    if check(&mut entry, &path.with_extension("wav")) {
                        entries.push(entry);
                    }
                }
                None => log::warn!("a saved result could not be read"),
            },
            _ => {}
        }
    }
    entries.sort_by_key(|e| std::cmp::Reverse(e.row.id));
    entries
}

/// Compares a saved result with its sound. False if it cannot be used.
fn check(entry: &mut Entry, sound: &Path) -> bool {
    let samples = wav::samples(sound).unwrap_or(0);
    let complete = entry.pieces.iter().all(|p| p.end.is_some());
    if complete {
        // Without exact places, the parts cannot be used, but the sound can.
        if entry.samples() != samples {
            entry.pieces.clear();
            entry.row.pieces = 0;
        }
        return sound.is_file();
    }
    // The app ended before it was complete. The sound is ahead of what was saved.
    for piece in &mut entry.pieces {
        piece.end = piece.end.filter(|end| *end <= samples);
    }
    let made = entry.samples();
    if made > 0
        && made != samples
        && let Err(e) = wav::cut(sound, made)
    {
        log::error!("closing a sound failed: {:?}", e.kind());
    }
    entry.row.status = Status::Stopped;
    entry.row.duration_ms = to_ms(made);
    let last = entry.pieces.iter().rfind(|p| p.end.is_some());
    let at = last.map_or(0, |p| p.to);
    entry.row.progress = Some(at as f32 / entry.text.len() as f32);
    true
}

fn read_saved(path: &Path) -> Option<Entry> {
    if fs::metadata(path).ok()?.len() > MAX_FILE_BYTES {
        return None;
    }
    let saved: Saved = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
    let named = path.file_stem()?.to_str()? == saved.id.to_string();
    if saved.version != VERSION || !named {
        return None;
    }
    let mut from = 0;
    let fits = saved.pieces.iter().all(|p| {
        let after = p.from >= std::mem::replace(&mut from, p.to);
        after && p.from < p.to && saved.text.get(p.range()).is_some()
    });
    let made = saved.pieces.iter().map_while(|p| p.end);
    if !fits || !made.is_sorted() {
        return None;
    }
    let voice_name = saved.voice_name.unwrap_or_else(|| {
        let voice = voices::find(&saved.choice.voice);
        voice.map_or_else(String::new, |v| v.name.to_string())
    });
    Some(Entry {
        row: Speech {
            id: saved.id,
            excerpt: excerpt(&saved.text),
            choice: saved.choice,
            voice_name,
            status: Status::Done,
            progress: None,
            remaining_ms: None,
            duration_ms: saved.duration_ms,
            pieces: saved.pieces.len(),
            gpu: saved.gpu,
            fell_back: false,
            skipped: saved.skipped,
            message: None,
        },
        text: saved.text,
        pieces: saved.pieces,
    })
}

/// For suggesting a file name: the first words of the text.
pub fn title(text: &str) -> String {
    let mut title = String::new();
    let in_word = |c: char| c.is_alphanumeric() || matches!(c, '\'' | '’' | '-');
    for word in text.split(|c| !in_word(c)).filter(|w| !w.is_empty()) {
        if title.chars().count() + word.chars().count() > 40 {
            break;
        }
        if !title.is_empty() {
            title.push(' ');
        }
        title += word;
    }
    if title.is_empty() {
        voices::UNNAMED.into()
    } else {
        title
    }
}

fn excerpt(text: &str) -> String {
    let mut out = String::new();
    for word in text.split_whitespace() {
        if !out.is_empty() {
            out.push(' ');
        }
        out.extend(word.chars().take(EXCERPT_CHARS));
        if out.chars().count() > EXCERPT_CHARS {
            return out.chars().take(EXCERPT_CHARS).chain(['…']).collect();
        }
    }
    out
}

fn gone() -> String {
    "This speech is no longer in the list.".into()
}

/// About one thread per processor core.
fn threads() -> u16 {
    let logical = thread::available_parallelism().map_or(2, |n| n.get());
    (logical / 2).clamp(1, 8) as u16
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::voices::VOICES;
    use std::time::{Duration, Instant};

    struct Setup {
        dir: tempfile::TempDir,
        speeches: Speeches,
    }

    impl Setup {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let speeches = open(dir.path());
            Self { dir, speeches }
        }

        fn say(&self, text: &str) -> Result<(), String> {
            self.speeches.speak(text.into(), options(true))
        }

        fn wait(&self, until: impl Fn() -> bool) -> Vec<Speech> {
            let start = Instant::now();
            while !until() {
                assert!(start.elapsed() < Duration::from_secs(20));
                thread::sleep(Duration::from_millis(10));
            }
            self.speeches.list()
        }

        fn finish(&self) -> Vec<Speech> {
            self.wait(|| !self.speeches.is_busy())
        }

        fn files(&self) -> Vec<String> {
            let files = fs::read_dir(self.dir.path().join("speeches"));
            names(files.into_iter().flatten())
        }
    }

    fn names(files: impl Iterator<Item = io::Result<fs::DirEntry>>) -> Vec<String> {
        let name = |f: io::Result<fs::DirEntry>| f.unwrap().file_name().into_string().unwrap();
        let mut names: Vec<_> = files.map(name).collect();
        names.sort();
        names
    }

    /// The engine is built by `cargo test` from `examples/fake_voice.rs`.
    fn open(dir: &Path) -> Speeches {
        let test = std::env::current_exe().unwrap();
        let name = format!("examples/fake_voice{}", std::env::consts::EXE_SUFFIX);
        let dirs = Dirs {
            speeches: dir.join("speeches"),
            samples: dir.join("samples"),
            unpacked: dir.join("unpacked"),
        };
        // How deep the test itself lies depends on the version of Cargo.
        let mut places = test.ancestors().map(|dir| dir.join(&name));
        let engine = places.find(|path| path.is_file());
        Speeches::open(dirs, engine.expect("cargo test builds the examples"))
    }

    fn options(gpu: bool) -> Options {
        with("af_heart", ModelId::Small, gpu)
    }

    fn with(voice: &str, model: ModelId, gpu: bool) -> Options {
        let voice = voices::find(voice).unwrap().clone();
        Options {
            choice: Choice::plain(&voice, model),
            voice,
            sample: None,
            gpu,
            model: "model".into(),
        }
    }

    #[test]
    fn results_are_saved_and_found_after_a_restart() {
        let setup = Setup::new();
        let text = "Good morning.\n\nHow are you?";
        setup.say(text).unwrap();
        let row = setup.finish().remove(0);
        assert_eq!(row.status, Status::Done, "{row:?}");
        assert_eq!(row.excerpt, "Good morning. How are you?");
        assert_eq!(row.gpu.as_deref(), Some("Fake GPU"));
        assert!(row.duration_ms > 0 && !row.skipped && !row.fell_back);

        let again = open(setup.dir.path());
        let loaded = again.list().remove(0);
        assert_eq!(loaded.duration_ms, row.duration_ms);
        assert_eq!(again.text(row.id).unwrap(), text);
        assert!(again.sound(row.id).unwrap().is_file());
        again.delete(row.id).unwrap();
        assert!(again.list().is_empty() && setup.files().is_empty());
        assert!(again.sound(row.id).is_none() && again.delete(row.id).is_err());
    }

    #[test]
    fn only_one_is_made_at_a_time_and_it_can_be_stopped() {
        let setup = Setup::new();
        setup.say("Please wait.").unwrap();
        let list = setup.wait(|| setup.speeches.list()[0].progress == Some(1.0));
        assert!(setup.say("More.").unwrap_err().contains("still being made"));
        assert!(setup.speeches.sample(&options(true)).is_err());
        assert!(setup.speeches.sound(list[0].id).is_none());
        setup.speeches.delete(list[0].id).unwrap();
        // Right after cancelling, the next one can start.
        setup.say("More.").unwrap();
        let list = setup.finish();
        assert_eq!((list.len(), list[0].status), (1, Status::Done));
        assert_eq!(setup.files().len(), 2, "{:?}", setup.files());
    }

    #[test]
    fn a_stopped_text_is_continued_also_after_a_restart() {
        let setup = Setup::new();
        setup.say("One.\nPlease wait.\nThree.\nFour.").unwrap();
        let id = setup.speeches.list()[0].id;
        setup.wait(|| setup.speeches.list()[0].progress > Some(0.4));
        assert!(setup.speeches.sound(id).is_none(), "still being made");
        setup.speeches.stop(id);
        let row = setup.finish().remove(0);
        assert_eq!((row.status, row.duration_ms), (Status::Stopped, 800));
        assert!(row.message.is_none() && setup.speeches.sound(id).is_some());

        // As if the app had crashed while the engine was writing.
        let sound = setup.dir.path().join(format!("speeches/{id}.wav"));
        let mut file = fs::File::options().append(true).open(&sound).unwrap();
        file.write_all(&[1; 999]).unwrap();
        drop(file);
        let again = open(setup.dir.path());
        let row = again.list().remove(0);
        assert_eq!((row.status, row.duration_ms), (Status::Stopped, 800));
        assert_eq!(wav::read(&sound).unwrap().len(), 800 * 24);
        assert_eq!(row.pieces, 4);

        again.resume(id, options(true)).unwrap();
        assert!(again.resume(id, options(true)).is_err());
        let wait = |until: &dyn Fn() -> bool| setup.wait(until);
        wait(&|| !again.is_busy());
        let row = again.list().remove(0);
        assert_eq!((row.status, row.duration_ms), (Status::Done, 1600));
        assert_eq!(wav::read(&sound).unwrap().len(), 1600 * 24);
        let ends = again.pieces(id).unwrap();
        let ends: Vec<_> = ends.iter().map(|p| (p.start_ms, p.end_ms)).collect();
        let expected = [(0, 400), (400, 800), (800, 1200), (1200, 1600)];
        assert_eq!(ends, expected.map(|(start, end)| (start, Some(end))));
        assert!(again.resume(id, options(true)).is_err());
        assert_eq!(open(setup.dir.path()).list()[0].status, Status::Done);

        // Nothing was made yet, so nothing is kept.
        again.speak("Wait.".into(), options(true)).unwrap();
        again.stop(again.list()[0].id);
        wait(&|| !again.is_busy());
        assert!(again.list().len() <= 2);
    }

    #[test]
    fn a_failure_keeps_what_was_made() {
        let setup = Setup::new();
        setup.say("One.\nDisk.\nThree.").unwrap();
        let row = setup.finish().remove(0);
        assert_eq!((row.status, row.duration_ms), (Status::Stopped, 400));
        assert!(row.message.unwrap().contains("not full"));
        // The graphics card fails at the second part, so the processor goes on.
        setup.say("One.\nCrash.\nThree.").unwrap();
        let row = setup.finish().remove(0);
        assert_eq!((row.status, row.duration_ms), (Status::Done, 1200));
        assert!(row.fell_back && row.gpu.is_none());
    }

    #[test]
    fn one_part_is_made_again_with_other_words() {
        let setup = Setup::new();
        setup.say("One.\nTwo.\nThree.").unwrap();
        let id = setup.finish().remove(0).id;
        let sound = setup.speeches.sound(id).unwrap();
        // So that the old and the new parts can be told apart.
        let mut old = wav::read(&sound).unwrap();
        old.fill(7);
        wav::write(&sound, &old).unwrap();
        let redo = |piece, text: &str| setup.speeches.redo(id, piece, text, &options(true));
        redo(1, " Number\n two, \u{e9}. ").unwrap();
        let new = wav::read(&sound).unwrap();
        let part = 400 * 24;
        assert_eq!(new.len(), old.len());
        assert!(new[..part] == old[..part] && new[part * 2..] == old[..part]);
        assert_ne!(new[part..part * 2], old[..part]);
        assert_eq!(
            setup.speeches.text(id).unwrap(),
            "One.\nNumber two, é.\nThree."
        );

        // A longer part moves the later ones.
        redo(1, &"Two words. ".repeat(40)).unwrap();
        let pieces = open(setup.dir.path()).pieces(id).unwrap();
        assert!(pieces[1].end_ms.unwrap() > 800 && pieces[2].text == "Three.");
        let last = pieces[2].end_ms.unwrap();
        assert_eq!(last, pieces[2].start_ms + 400);
        assert_eq!(setup.speeches.list()[0].duration_ms, last);
        assert!(redo(1, " ").is_err() && redo(9, "Hi").is_err());
        assert_eq!(setup.files().len(), 2, "{:?}", setup.files());
    }

    #[test]
    fn large_models_get_english_numbers_as_words() {
        let voice = VOICES.iter().find(|v| v.models[0] == ModelId::Expressive);
        let mut options = options(true);
        options.choice = Choice::plain(voice.unwrap(), ModelId::Expressive);
        let mut read = |language: Option<&str>, text: &str| {
            options.choice.language = language.map(Into::into);
            Reader::new(&options, text).read(text, 0)[0].text.clone()
        };
        assert_eq!(read(Some("en"), "Take 2."), "Take two.");
        assert_eq!(read(Some("de"), "Nimm 2."), "Nimm 2.");
        assert_eq!(read(None, "Take 2 of the cakes."), "Take two of the cakes.");
        assert_eq!(read(None, "Quiero 2 pasteles."), "Quiero 2 pasteles.");
    }

    #[test]
    fn the_processor_takes_over_when_the_graphics_card_fails() {
        let setup = Setup::new();
        setup.say("Crash.").unwrap();
        let row = setup.finish().remove(0);
        assert_eq!(row.status, Status::Done);
        assert!(row.fell_back && row.gpu.is_none());
    }

    #[test]
    fn the_model_stays_loaded_until_it_is_not_used() {
        let mut setup = Setup::new();
        setup.speeches.keep = Duration::from_secs(1);
        let starts = || fs::read(setup.dir.path().join("unpacked/starts")).map_or(0, |f| f.len());
        let turbo = |text: &str| {
            let options = with("turbo", ModelId::Turbo, true);
            setup.speeches.speak(text.into(), options).unwrap();
            setup.finish().remove(0)
        };
        assert_eq!(setup.speeches.loaded(), None);
        turbo("One.");
        let loaded = setup.speeches.loaded().unwrap();
        assert_eq!((loaded.model, loaded.phase), (ModelId::Turbo, Phase::Ready));
        assert_eq!(loaded.gpu.as_deref(), Some("Fake GPU"));
        assert_eq!(turbo("Two.").status, Status::Done);
        assert_eq!(starts(), 1);

        // A kept engine that has crashed is replaced, still on the graphics card.
        let row = turbo("See you later.");
        assert!(row.status == Status::Done && row.gpu.is_some() && !row.fell_back);
        assert_eq!(starts(), 2);

        // Another model takes its place.
        let mut other = options(true);
        other.model = "other".into();
        setup.speeches.speak("Three.".into(), other).unwrap();
        setup.finish();
        assert_eq!(setup.speeches.loaded().unwrap().model, ModelId::Small);
        assert_eq!(starts(), 3);

        setup.speeches.unload();
        assert_eq!(setup.speeches.loaded(), None);
        turbo("Four.");
        assert_eq!(starts(), 4);
        setup.wait(|| setup.speeches.loaded().is_none());
        assert_eq!(turbo("Five.").status, Status::Done);
        assert_eq!(starts(), 5);
    }

    #[test]
    fn failures_are_explained_and_leave_no_files() {
        let setup = Setup::new();
        setup.say("世界 …").unwrap();
        let row = setup.finish().remove(0);
        assert_eq!(row.status, Status::Failed);
        assert!(row.message.unwrap().contains("reads English"));
        setup.say("Disk.").unwrap();
        let row = setup.finish().remove(0);
        assert!(row.message.unwrap().contains("not full"));
        assert!(setup.files().is_empty());
        setup.speeches.delete(row.id).unwrap();
        assert_eq!(setup.speeches.list().len(), 1);

        assert!(setup.say(" \n").is_err());
        assert!(setup.say(&"a".repeat(MAX_TEXT_CHARS + 1)).is_err());
        let mut odd = options(true);
        odd.choice.speed = f32::NAN;
        assert!(setup.speeches.speak("Hi".into(), odd).is_err());
    }

    #[test]
    fn each_model_gets_only_what_it_understands() {
        let mut ryan = with("ryan", ModelId::Expressive, true);
        ryan.choice.directions = " Whispering ".into();
        ryan.choice.language = Some("de".into());
        assert_eq!(
            ryan.voice().unwrap(),
            protocol::Voice::Expressive {
                name: "ryan".into(),
                directions: "Whispering".into(),
                language: Some("de".into()),
            }
        );
        ryan.choice.language = Some("pl".into());
        assert!(ryan.voice().unwrap_err().contains("language"));
        ryan.choice.language = None;
        ryan.choice.directions = "a".repeat(MAX_DIRECTIONS_CHARS + 1);
        assert!(ryan.voice().is_err());
        assert!(with("ryan", ModelId::Small, true).voice().is_err());

        let mut mine = with("turbo", ModelId::Turbo, true);
        assert_eq!(mine.voice().unwrap(), protocol::Voice::Turbo);
        mine.voice.models = crate::own::MODELS;
        mine.sample = Some(("a.wav".into(), Some("Hi".into())));
        mine.choice.model = ModelId::Cloning;
        assert!(matches!(
            mine.voice().unwrap(),
            protocol::Voice::Cloned { said: Some(_), .. }
        ));
        mine.choice.model = ModelId::Languages;
        assert!(mine.voice().is_err(), "needs a language");
        mine.choice.language = Some("pl".into());
        assert!(mine.voice().is_ok());
        mine.choice.emotion = 2.0;
        assert!(mine.voice().is_err());
    }

    #[test]
    fn voices_are_made_from_words_and_can_be_cancelled() {
        let setup = Setup::new();
        let voices = OwnVoices::open(setup.dir.path().join("voices"));
        let make = |words: &str| {
            let model = Path::new("model");
            setup.speeches.describe(words, model, true, &voices)
        };
        let draft = make("Old  and calm").unwrap();
        assert!(draft.duration_ms > 0 && voices.draft_file(draft.id).unwrap().is_file());
        let saved = voices.save(draft.id, "Old", "").unwrap();
        assert_eq!(saved.about, "“Old and calm”");
        assert!(make(" ").is_err());
        thread::scope(|scope| {
            let waiting = scope.spawn(|| make("wait"));
            setup.wait(|| setup.speeches.is_busy());
            setup.speeches.cancel_making();
            assert_eq!(waiting.join().unwrap().unwrap_err(), "Cancelled.");
        });
        assert!(!setup.speeches.is_busy());
        assert!(make("Young").is_ok());
    }

    #[test]
    fn results_of_the_first_version_are_still_listed() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("speeches");
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("5.wav"), "sound").unwrap();
        let saved = r#"{"version":1,"id":5,"text":"Hi","voice":"bm_george","speed":1.1,
            "durationMs":400,"gpu":null,"skipped":false}"#;
        fs::write(folder.join("5.json"), saved).unwrap();
        let row = open(dir.path()).list().remove(0);
        assert_eq!((&*row.voice_name, row.choice.speed), ("George", 1.1));
        assert_eq!(row.choice.model, ModelId::Small);
        assert_eq!((row.status, row.pieces), (Status::Done, 0));
    }

    #[test]
    fn leftovers_are_removed_and_unknown_files_are_kept() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("speeches");
        fs::create_dir(&folder).unwrap();
        for name in ["5.part", "6.wav", "mine.wav", "7.json", "8.json"] {
            fs::write(folder.join(name), "{}").unwrap();
        }
        assert!(open(dir.path()).list().is_empty());
        let left = names(fs::read_dir(&folder).unwrap());
        assert_eq!(left, ["7.json", "8.json", "mine.wav"]);
    }

    #[test]
    fn a_sample_is_made_once() {
        let setup = Setup::new();
        let path = setup.speeches.sample(&options(false)).unwrap();
        fs::write(&path, "kept").unwrap();
        setup.speeches.sample(&options(false)).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"kept");
        assert!(setup.speeches.list().is_empty() && !setup.speeches.is_busy());
    }

    #[test]
    fn names_and_excerpts_stay_short() {
        assert_eq!(title("Don't: stop/me \"now\""), "Don't stop me now");
        assert_eq!(title("…"), "Speech");
        assert!(title(&"word ".repeat(50)).len() <= 41);
        assert_eq!(excerpt(&"ab ".repeat(100)).chars().count(), 201);
        assert_eq!(excerpt(" a\n b "), "a b");
    }
}
