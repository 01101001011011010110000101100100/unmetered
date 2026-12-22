//! The list of files and recordings: waiting, in progress and finished. One is
//! transcribed at a time. Finished transcripts are saved on this PC and stay
//! until the user removes them. Recordings stay as long as their row does.

use crate::{
    SAMPLE_RATE, Segment, Turn,
    engine::{Canceller, Engines, RunError, run, run_with_fallback},
    models::{Models, Tier},
    speakers,
};
use serde::{Deserialize, Serialize};
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    thread,
    time::{SystemTime, UNIX_EPOCH},
};
use time::{OffsetDateTime, UtcOffset};
use unmetered_desktop_core::{recorder::repair, store::write_atomic};
use unmetered_transcribe_protocol::{Event, Failure, Request, SpeakersRequest};

/// The format of saved transcripts.
const VERSION: u32 = 1;
const MAX_FILE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_JOBS_WAITING: usize = 200;
const MAX_EDIT_CHARS: usize = 5000;
const MAX_NAME_CHARS: usize = 60;
/// About two lines in the list.
const EXCERPT_CHARS: usize = 160;
/// How much is shown before the words that were searched for.
const BEFORE_MATCH_CHARS: usize = 40;

/// How to transcribe the files being added.
#[derive(Clone, Debug)]
pub struct Options {
    pub tier: Tier,
    /// `None` detects the language.
    pub language: Option<String>,
    /// Try the graphics card first.
    pub gpu: bool,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Queued,
    Running,
    Done,
    Failed,
    Cancelled,
}

/// One row of the list. The text itself is requested separately.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    /// Also the time it was added, in milliseconds since 1970.
    pub id: u64,
    pub name: String,
    /// Recorded here, so the sound belongs to this row as well.
    pub recorded: bool,
    pub status: Status,
    pub tier: Tier,
    /// The chosen language, or the detected one once it is known.
    pub language: Option<String>,
    pub position_ms: u64,
    pub duration_ms: Option<u64>,
    /// The graphics card that was used. `None` means the processor.
    pub gpu: Option<String>,
    /// The graphics card failed, so the processor took over.
    pub fell_back: bool,
    /// An explanation for the user.
    pub message: Option<String>,
    /// The app knows where the sound is, though it may have been moved.
    pub sound: bool,
    /// The names of the people who speak. Segments refer to them by their place
    /// here. Empty until speakers were told apart.
    pub speakers: Vec<String>,
    /// Speakers are being told apart, or will be.
    pub labelling: Option<Labelling>,
    /// Why speakers could not be told apart, for the user.
    pub speakers_message: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Labelling {
    /// Otherwise it waits for another file.
    pub running: bool,
    pub position_ms: u64,
    /// How many people speak, if the user knows.
    pub people: Option<u8>,
}

/// A row whose name or text contains what was searched for.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Match {
    pub id: u64,
    /// The text around the first match, or the first words when only the name
    /// matches.
    pub excerpt: String,
}

struct Entry {
    job: Job,
    segments: Vec<Segment>,
    /// Where the sound is. `None` for transcripts saved before this was kept.
    media: Option<PathBuf>,
    /// Where the sound could no longer be read.
    damaged_at_ms: Option<u64>,
    /// `None` for transcripts loaded from disk, which cannot be run again.
    source: Option<Source>,
}

struct Source {
    path: PathBuf,
    options: Options,
}

impl Entry {
    fn text(&self) -> String {
        self.segments.iter().map(|s| s.text.as_str()).collect()
    }

    fn row(&self) -> Job {
        Job {
            sound: self.media.is_some(),
            ..self.job.clone()
        }
    }
}

/// A finished transcript on disk.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    version: u32,
    id: u64,
    name: String,
    tier: Tier,
    language: Option<String>,
    duration_ms: Option<u64>,
    gpu: Option<String>,
    /// For listening later. Not used for recordings, which have their own place.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    media: Option<PathBuf>,
    /// Set when the file could only be read in part.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    damaged_at_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    speakers: Vec<String>,
    segments: Vec<Segment>,
}

/// Work for the engine.
enum Task {
    Transcribe(PathBuf, Options),
    Label(Option<u8>),
}

/// Cheap to clone; all clones share the same state.
#[derive(Clone)]
pub struct Jobs {
    dir: Arc<Path>,
    recordings: Arc<Path>,
    engines: Arc<Engines>,
    models: Models,
    state: Arc<Mutex<State>>,
}

#[derive(Default)]
struct State {
    /// Newest first.
    entries: Vec<Entry>,
    last_id: u64,
    running: Option<(u64, Arc<Canceller>)>,
    working: bool,
}

impl State {
    fn new_id(&mut self) -> u64 {
        self.last_id = now_ms().max(self.last_id + 1);
        self.last_id
    }

    fn find(&mut self, id: u64) -> Result<&mut Entry, String> {
        self.entries
            .iter_mut()
            .find(|e| e.job.id == id)
            .ok_or_else(|| "This file is no longer in the list.".into())
    }
}

impl Jobs {
    /// Loads earlier transcripts from `dir`, and recordings that have none yet
    /// because the app was closed or crashed. Files that cannot be read are
    /// left alone and not listed. Call it while nothing is being recorded.
    pub fn open(dir: PathBuf, recordings: PathBuf, engines: Engines, models: Models) -> Self {
        let mut entries = load(&dir);
        recover(&recordings, &mut entries);
        entries.sort_by_key(|e| std::cmp::Reverse(e.job.id));
        Self {
            dir: dir.into(),
            recordings: recordings.into(),
            engines: engines.into(),
            models,
            state: Arc::new(Mutex::new(State {
                last_id: entries.first().map_or(0, |e| e.job.id),
                entries,
                ..Default::default()
            })),
        }
    }

    /// Files are being transcribed or waiting for it.
    pub fn is_busy(&self) -> bool {
        self.lock().working
    }

    pub fn list(&self) -> Vec<Job> {
        self.lock().entries.iter().map(Entry::row).collect()
    }

    /// Looks for `words` in names and texts, ignoring case. Newest first.
    pub fn search(&self, words: &str) -> Vec<Match> {
        let words = words.trim().to_lowercase();
        if words.is_empty() {
            return Vec::new();
        }
        let state = self.lock();
        let find = |e: &Entry| {
            let text = e.text();
            let lower = text.to_lowercase();
            let excerpt = match lower.find(&words) {
                Some(at) => {
                    // Counted in characters, as their size can depend on case.
                    let before = lower[..at].chars().count();
                    around(&text, before)
                }
                None if e.job.name.to_lowercase().contains(&words) => {
                    excerpt(text.chars(), EXCERPT_CHARS)
                }
                None => return None,
            };
            Some(Match {
                id: e.job.id,
                excerpt,
            })
        };
        state.entries.iter().filter_map(find).collect()
    }

    pub fn segments(&self, id: u64) -> Result<Vec<Segment>, String> {
        Ok(self.lock().find(id)?.segments.clone())
    }

    /// The text with the names of the speakers.
    pub fn transcript(&self, id: u64) -> Result<(Vec<Segment>, Vec<String>), String> {
        let mut state = self.lock();
        let entry = state.find(id)?;
        Ok((entry.segments.clone(), entry.job.speakers.clone()))
    }

    /// The file name without its extension, for suggesting an export name.
    pub fn title(&self, id: u64) -> Result<String, String> {
        let Job { name, recorded, .. } = self.lock().find(id)?.job.clone();
        if recorded {
            return Ok(name); // has no extension
        }
        let stem = Path::new(&name).file_stem();
        Ok(stem.map_or(name.clone(), |s| s.to_string_lossy().into_owned()))
    }

    pub fn add(&self, paths: Vec<PathBuf>, options: &Options) -> Result<(), String> {
        let files: Vec<_> = paths.into_iter().filter(|p| p.is_file()).collect();
        if files.is_empty() {
            return Err("No files were added. Folders are not supported.".into());
        }
        let mut state = self.lock();
        let waiting = state
            .entries
            .iter()
            .filter(|e| e.job.status == Status::Queued)
            .count();
        if waiting + files.len() > MAX_JOBS_WAITING {
            return Err(format!(
                "At most {MAX_JOBS_WAITING} files can wait at the same time."
            ));
        }
        for path in files {
            let name = path.file_name().unwrap_or(path.as_os_str());
            let name = name.to_string_lossy().into_owned();
            let id = state.new_id();
            state
                .entries
                .insert(0, waiting_entry(id, name, path, options));
        }
        self.start_worker(&mut state)
    }

    /// An id for a new recording and the file it belongs in.
    pub fn new_recording(&self) -> (u64, PathBuf) {
        let id = self.lock().new_id();
        (id, self.recording_file(id))
    }

    /// Queues a recording made with `new_recording`. Never refused because of
    /// a long queue, since it exists only here.
    pub fn add_recording(&self, id: u64, length_ms: u64, options: &Options) -> Result<(), String> {
        let path = self.recording_file(id);
        let mut entry = waiting_entry(id, recording_name(id), path, options);
        entry.job.recorded = true;
        entry.job.duration_ms = Some(length_ms);
        let mut state = self.lock();
        state.entries.insert(0, entry);
        self.start_worker(&mut state)
    }

    /// The sound of a recording.
    pub fn recording(&self, id: u64) -> Result<PathBuf, String> {
        if self.lock().find(id)?.job.recorded {
            Ok(self.recording_file(id))
        } else {
            Err("This file was not recorded here.".into())
        }
    }

    /// The sound of any row, for listening. It may have been moved.
    pub fn sound(&self, id: u64) -> Option<PathBuf> {
        self.lock().find(id).ok()?.media.clone()
    }

    pub fn cancel(&self, id: u64) -> Result<(), String> {
        let mut state = self.lock();
        if let Some((running, canceller)) = &state.running
            && *running == id
        {
            canceller.cancel();
            return Ok(());
        }
        let job = &mut state.find(id)?.job;
        job.labelling = None;
        if job.status == Status::Queued {
            job.status = Status::Cancelled;
        }
        Ok(())
    }

    /// Starts again with the current options, as the old ones may have been
    /// the problem.
    pub fn retry(&self, id: u64, options: &Options) -> Result<(), String> {
        let mut state = self.lock();
        let entry = state.find(id)?;
        let again = matches!(entry.job.status, Status::Failed | Status::Cancelled);
        let Some(source) = entry.source.as_mut().filter(|_| again) else {
            return Err("This file cannot be started again.".into());
        };
        source.options = options.clone();
        entry.job.tier = options.tier;
        entry.job.language = options.language.clone();
        entry.job.status = Status::Queued;
        entry.job.message = None;
        self.start_worker(&mut state)
    }

    /// Takes the row off the list and deletes its transcript and, if it was
    /// recorded here, its sound. Files added by the user are never touched.
    pub fn remove(&self, id: u64) -> Result<(), String> {
        let mut state = self.lock();
        let job = &state.find(id)?.job;
        if job.status == Status::Running {
            return Err("This file is still being transcribed. Cancel it first.".into());
        }
        if job.labelling.as_ref().is_some_and(|l| l.running) {
            return Err("Its speakers are still being labelled. Cancel that first.".into());
        }
        // The sound goes first: a transcript without it still works.
        let sound = job.recorded.then(|| self.recording_file(id));
        for file in sound.into_iter().chain([self.file(id)]) {
            match fs::remove_file(file) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => {
                    log::error!("deleting a transcript failed: {:?}", e.kind());
                    return Err("It could not be deleted. Try again.".into());
                }
                _ => {}
            }
        }
        state.entries.retain(|e| e.job.id != id);
        Ok(())
    }

    /// Replaces the text of one segment and saves the transcript.
    pub fn edit(&self, id: u64, index: usize, text: &str) -> Result<(), String> {
        if text.chars().count() > MAX_EDIT_CHARS {
            return Err(format!(
                "One section can have at most {MAX_EDIT_CHARS} characters."
            ));
        }
        self.change(id, |segments, _| {
            let segment = segments.get_mut(index).ok_or(NO_SECTION)?;
            // The leading space says that the language separates words by spaces.
            let space = if segment.text.starts_with(' ') {
                " "
            } else {
                ""
            };
            let words: Vec<_> = text.split_whitespace().collect();
            segment.text = format!("{space}{}", words.join(" "));
            Ok(())
        })
    }

    /// Finds out who speaks when, in the background. Replaces earlier labels.
    /// `people` is how many speak, if the user knows.
    pub fn label_speakers(&self, id: u64, people: Option<u8>) -> Result<(), String> {
        if self.models.speaker_paths().is_none() {
            return Err("Download the speaker models first.".into());
        }
        let mut state = self.lock();
        let entry = state.find(id)?;
        if entry.job.status != Status::Done || entry.segments.is_empty() {
            return Err("Only finished transcripts with text can get speaker labels.".into());
        }
        if entry.media.is_none() {
            return Err("The app does not know where the sound is. Add the file again.".into());
        }
        if entry.job.labelling.is_some() {
            return Ok(());
        }
        entry.job.speakers_message = None;
        entry.job.labelling = Some(Labelling {
            running: false,
            position_ms: 0,
            people: people.map(|p| p.max(1)),
        });
        self.start_worker(&mut state)
    }

    /// Gives a person another name. Two people with the same name become one.
    pub fn rename_speaker(&self, id: u64, speaker: usize, name: &str) -> Result<(), String> {
        let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
        if name.is_empty() {
            return Err("Enter a name.".into());
        }
        if name.chars().count() > MAX_NAME_CHARS {
            return Err(format!(
                "A name can have at most {MAX_NAME_CHARS} characters."
            ));
        }
        self.change(id, |segments, names| {
            let old = names.get_mut(speaker).ok_or(NO_PERSON)?;
            *old = name.clone();
            let same = (0..names.len()).find(|&i| i != speaker && names[i] == name);
            if let Some(same) = same {
                let theirs = segments.iter_mut().filter(|s| s.speaker == Some(speaker));
                theirs.for_each(|s| s.speaker = Some(same));
            }
            forget_silent(segments, names);
            Ok(())
        })
    }

    /// Corrects who said the sections from `first` to `last`. `None` is someone
    /// who is not in the list yet.
    pub fn set_speaker(
        &self,
        id: u64,
        first: usize,
        last: usize,
        speaker: Option<usize>,
    ) -> Result<(), String> {
        self.change(id, |segments, names| {
            let speaker = speaker.unwrap_or(names.len());
            if speaker == names.len() {
                let free = (1..).map(person).find(|n| !names.contains(n));
                names.extend(free);
            }
            if speaker >= names.len() {
                return Err(NO_PERSON);
            }
            let sections = segments.get_mut(first..=last).ok_or(NO_SECTION)?;
            sections.iter_mut().for_each(|s| s.speaker = Some(speaker));
            forget_silent(segments, names);
            Ok(())
        })
    }

    /// Takes all speaker labels away. The text stays.
    pub fn clear_speakers(&self, id: u64) -> Result<(), String> {
        self.change(id, |segments, names| {
            segments.iter_mut().for_each(|s| s.speaker = None);
            names.clear();
            Ok(())
        })
    }

    /// Changes a finished transcript and saves it, or leaves it as it was.
    fn change(
        &self,
        id: u64,
        change: impl FnOnce(&mut Vec<Segment>, &mut Vec<String>) -> Result<(), &'static str>,
    ) -> Result<(), String> {
        let mut state = self.lock();
        let entry = state.find(id)?;
        if entry.job.status != Status::Done {
            return Err("Only finished transcripts can be edited.".into());
        }
        // Labelling can split sections, so their numbers would no longer fit.
        if entry.job.labelling.is_some() {
            return Err("Wait until the speakers are labelled.".into());
        }
        self.apply(entry, change)
    }

    fn apply(
        &self,
        entry: &mut Entry,
        change: impl FnOnce(&mut Vec<Segment>, &mut Vec<String>) -> Result<(), &'static str>,
    ) -> Result<(), String> {
        let before = (entry.segments.clone(), entry.job.speakers.clone());
        let result = change(&mut entry.segments, &mut entry.job.speakers)
            .map_err(str::to_owned)
            .and_then(|()| {
                self.save(entry).map_err(|e| {
                    log::error!("saving an edited transcript failed: {:?}", e.kind());
                    NOT_SAVED.to_owned()
                })
            });
        if result.is_err() {
            (entry.segments, entry.job.speakers) = before;
        }
        result
    }

    fn start_worker(&self, state: &mut State) -> Result<(), String> {
        if state.working {
            return Ok(());
        }
        let this = self.clone();
        thread::Builder::new()
            .name("transcribe".into())
            .spawn(move || this.work())
            .map_err(|_| "Transcribing could not be started. Try again.")?;
        // The worker waits for the lock, so this is set before it looks.
        state.working = true;
        Ok(())
    }

    /// Runs waiting files, oldest first, until none are left. Speaker labels
    /// come before them: they are quick, and the user is looking at the text.
    fn work(&self) {
        loop {
            let canceller = Arc::new(Canceller::default());
            let (id, task) = {
                let mut state = self.lock();
                state.running = None;
                let find = |waits: fn(&Job) -> bool| {
                    let mut entries = state.entries.iter();
                    entries.rposition(|e| waits(&e.job))
                };
                let next = find(|job| job.labelling.is_some())
                    .or_else(|| find(|job| job.status == Status::Queued));
                let Some(index) = next else {
                    state.working = false;
                    return;
                };
                let entry = &mut state.entries[index];
                let task = if let Some(labelling) = &mut entry.job.labelling {
                    labelling.running = true;
                    Task::Label(labelling.people)
                } else if let Some(Source { path, options }) = &entry.source {
                    entry.job.status = Status::Running;
                    Task::Transcribe(path.clone(), options.clone())
                } else {
                    entry.job.status = Status::Failed; // never queued without one
                    continue;
                };
                let id = entry.job.id;
                state.running = Some((id, canceller.clone()));
                (id, task)
            };
            match task {
                Task::Transcribe(path, options) => {
                    let result = self.transcribe(id, path, options, &canceller);
                    self.finish(id, result);
                }
                Task::Label(people) => {
                    let result = self.find_speakers(id, people, &canceller);
                    self.finish_labelling(id, result);
                }
            }
        }
    }

    fn transcribe(
        &self,
        id: u64,
        path: PathBuf,
        options: Options,
        canceller: &Canceller,
    ) -> Result<(), Stopped> {
        let Some(model) = self.models.installed_path(options.tier) else {
            return Err(Stopped::Failed("Its speech model is no longer installed."));
        };
        if !media_support_installed() {
            return Err(Stopped::Failed(
                "This edition of Windows comes without media support. Install the \
                Media Feature Pack in Windows Settings, under Optional features.",
            ));
        }
        let request = Request {
            model,
            media: path,
            language: options.language.clone(),
            threads: threads(),
            live: false,
            preview: false,
        };
        let result = run_with_fallback(
            &self.engines,
            options.gpu,
            &request,
            canceller,
            |fell_back| self.reset(id, options.language.clone(), fell_back),
            |event| self.on_event(id, event),
        );
        result.map_err(|e| {
            if e != RunError::Cancelled {
                log::error!("transcribing failed: {e:?}");
            }
            match e {
                RunError::Failed(Failure::Unsupported | Failure::Unreadable) => {
                    Stopped::Unreadable(explain(e))
                }
                _ => Stopped::Failed(explain(e)),
            }
        })
    }

    fn find_speakers(
        &self,
        id: u64,
        people: Option<u8>,
        canceller: &Canceller,
    ) -> Result<Vec<Turn>, RunError> {
        let [turns_model, voices_model] = self
            .models
            .speaker_paths()
            .ok_or(RunError::Failed(Failure::Model))?;
        let request = SpeakersRequest {
            turns_model,
            voices_model,
            media: self
                .sound(id)
                .ok_or(RunError::Failed(Failure::Unreadable))?,
            threads: threads(),
            people,
        };
        let mut turns = Vec::new();
        run(
            &self.engines.cpu,
            &request,
            canceller,
            |event| match event {
                Event::Turn(turn) => turns.push(turn),
                Event::Progress { position_ms } => {
                    if let Ok(entry) = self.lock().find(id)
                        && let Some(labelling) = &mut entry.job.labelling
                    {
                        labelling.position_ms = position_ms;
                    }
                }
                _ => {}
            },
        )?;
        Ok(turns)
    }

    fn finish_labelling(&self, id: u64, result: Result<Vec<Turn>, RunError>) {
        // Not under the lock, as it takes a moment for a long file. Nothing else
        // changes the text in the meantime.
        let result = result.and_then(|turns| {
            let segments = self.segments(id).map_err(|_| RunError::Cancelled)?;
            Ok(speakers::label(&segments, &turns))
        });
        let mut state = self.lock();
        let Ok(entry) = state.find(id) else { return };
        entry.job.labelling = None;
        let saved = match result {
            Err(RunError::Cancelled) => return,
            Err(e) => {
                log::error!("labelling speakers failed: {e:?}");
                Err(explain_labelling(e).to_owned())
            }
            Ok((_, 0)) => Err("No voices could be told apart in this file.".to_owned()),
            Ok((labelled, people)) => self.apply(entry, |segments, names| {
                *segments = labelled;
                *names = (1..=people).map(person).collect();
                Ok(())
            }),
        };
        entry.job.speakers_message = saved.err();
    }

    /// Clears what an earlier attempt produced.
    fn reset(&self, id: u64, language: Option<String>, fell_back: bool) {
        if let Ok(entry) = self.lock().find(id) {
            entry.segments.clear();
            entry.job.language = language;
            entry.job.position_ms = 0;
            entry.job.gpu = None;
            entry.job.fell_back = fell_back;
            entry.damaged_at_ms = None;
        }
    }

    fn on_event(&self, id: u64, event: Event) {
        let mut state = self.lock();
        let Ok(entry) = state.find(id) else { return };
        match event {
            Event::Started { gpu, duration_ms } => {
                entry.job.gpu = gpu;
                entry.job.duration_ms = duration_ms;
            }
            Event::Language { code } => entry.job.language = Some(code),
            Event::Progress { position_ms } => entry.job.position_ms = position_ms,
            Event::Segment(segment) => entry.segments.push(segment),
            Event::Turn(_) | Event::Preview { .. } | Event::Done | Event::Failed { .. } => {}
        }
    }

    fn finish(&self, id: u64, result: Result<(), Stopped>) {
        let mut state = self.lock();
        let cancelled = state
            .running
            .as_ref()
            .is_some_and(|(_, canceller)| canceller.is_cancelled());
        let Ok(entry) = state.find(id) else { return };
        let result = match result {
            // Most of a long file may well be fine.
            Err(Stopped::Unreadable(_)) if !cancelled && !entry.segments.is_empty() => {
                entry.damaged_at_ms = Some(entry.job.position_ms);
                Ok(())
            }
            result => result,
        };
        match result {
            Ok(()) => {
                entry.job.status = Status::Done;
                entry.job.message = match entry.damaged_at_ms {
                    Some(at) => Some(damaged(at)),
                    None if entry.segments.is_empty() => Some("No speech was found.".into()),
                    None => None,
                };
                if let Err(e) = self.save(entry) {
                    log::error!("saving a transcript failed: {:?}", e.kind());
                    entry.job.message = Some(
                        "The transcript could not be saved on this PC. Export it before you \
                         close the app."
                            .into(),
                    );
                }
            }
            Err(Stopped::Unreadable(message) | Stopped::Failed(message)) => {
                entry.segments.clear();
                (entry.job.status, entry.job.message) = if cancelled {
                    (Status::Cancelled, None)
                } else {
                    (Status::Failed, Some(message.into()))
                };
            }
        }
    }

    fn save(&self, entry: &Entry) -> io::Result<()> {
        let job = &entry.job;
        let saved = Saved {
            version: VERSION,
            id: job.id,
            name: job.name.clone(),
            tier: job.tier,
            language: job.language.clone(),
            duration_ms: job.duration_ms,
            gpu: job.gpu.clone(),
            media: entry.media.clone().filter(|_| !job.recorded),
            damaged_at_ms: entry.damaged_at_ms,
            speakers: job.speakers.clone(),
            segments: entry.segments.clone(),
        };
        write_atomic(&self.file(job.id), &serde_json::to_vec(&saved)?)
    }

    fn file(&self, id: u64) -> PathBuf {
        self.dir.join(format!("{id}.json"))
    }

    fn recording_file(&self, id: u64) -> PathBuf {
        self.recordings.join(format!("{id}.wav"))
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

const NO_SECTION: &str = "This section no longer exists.";
const NO_PERSON: &str = "This person is no longer in the list.";
const NOT_SAVED: &str = "Your change could not be saved. Check that the disk is not full.";

/// The name of someone until the user gives a better one. Counted from 1.
fn person(number: usize) -> String {
    format!("Person {number}")
}

/// Takes people without any text off the list.
fn forget_silent(segments: &mut [Segment], names: &mut Vec<String>) {
    for gone in (0..names.len()).rev() {
        if segments.iter().any(|s| s.speaker == Some(gone)) {
            continue;
        }
        names.remove(gone);
        for speaker in segments.iter_mut().filter_map(|s| s.speaker.as_mut()) {
            if *speaker > gone {
                *speaker -= 1;
            }
        }
    }
}

fn waiting_entry(id: u64, name: String, path: PathBuf, options: &Options) -> Entry {
    Entry {
        job: Job {
            id,
            name,
            recorded: false,
            status: Status::Queued,
            tier: options.tier,
            language: options.language.clone(),
            position_ms: 0,
            duration_ms: None,
            gpu: None,
            fell_back: false,
            message: None,
            sound: true,
            speakers: Vec::new(),
            labelling: None,
            speakers_message: None,
        },
        segments: Vec::new(),
        media: Some(path.clone()),
        damaged_at_ms: None,
        source: Some(Source {
            path,
            options: options.clone(),
        }),
    }
}

/// The first `length` characters on one line.
fn excerpt(text: impl Iterator<Item = char>, length: usize) -> String {
    let mut text = text.skip_while(|c| c.is_whitespace());
    let mut start: String = text.by_ref().take(length).collect();
    if text.next().is_some() {
        // Not in the middle of a word, unless the language has no spaces.
        let word = start.rfind(char::is_whitespace).unwrap_or(0);
        if word > start.len() / 2 {
            start.truncate(word);
        }
        start.truncate(start.trim_end().len());
        start.push('…');
    }
    start
}

/// The text around the character at `at`, beginning with a whole word.
fn around(text: &str, at: usize) -> String {
    let from = at.saturating_sub(BEFORE_MATCH_CHARS);
    if from == 0 {
        return excerpt(text.chars(), EXCERPT_CHARS);
    }
    let before = text.chars().skip(from).take(at - from);
    // Languages without spaces are cut between any two characters.
    let word = before.clone().position(char::is_whitespace).unwrap_or(0);
    let rest = text.chars().skip(from + word);
    format!("…{}", excerpt(rest, EXCERPT_CHARS))
}

/// The local time at which the recording began. Also a valid file name.
fn recording_name(id: u64) -> String {
    let Ok(began) = OffsetDateTime::from_unix_timestamp((id / 1000) as i64) else {
        return "Recording".into();
    };
    let began = began.to_offset(UtcOffset::local_offset_at(began).unwrap_or(UtcOffset::UTC));
    format!(
        "Recording {} {:02}.{:02}",
        began.date(),
        began.hour(),
        began.minute()
    )
}

/// Why a file was not transcribed to its end, for the user.
enum Stopped {
    /// The sound cannot be read from here on.
    Unreadable(&'static str),
    Failed(&'static str),
}

fn damaged(at_ms: u64) -> String {
    let seconds = at_ms / 1000;
    let (h, m, s) = (seconds / 3600, seconds / 60 % 60, seconds % 60);
    let at = if h > 0 {
        format!("{h}:{m:02}:{s:02}")
    } else {
        format!("{m}:{s:02}")
    };
    format!("The file is damaged or incomplete after {at}. The text ends there.")
}

pub(crate) fn explain(error: RunError) -> &'static str {
    match error {
        RunError::Cancelled => "Cancelled.",
        RunError::NotStarted => {
            "The speech engine could not be started. Installing the app again may help."
        }
        RunError::Crashed => {
            "The speech engine stopped unexpectedly. The PC may be low on memory: close other \
             programs or choose a smaller model, then try again."
        }
        RunError::Failed(reason) => match reason {
            Failure::Unreadable => "The file could not be opened. It may have been moved.",
            Failure::Unsupported => {
                "The sound in this file cannot be read. It may be damaged \
                 or protected. Converting it to MP3 or MP4 can help."
            }
            Failure::NoAudio => "This file has no sound.",
            Failure::Model => {
                "The speech model could not be loaded. Delete it on the Models page and \
                 download it again."
            }
            Failure::NoGpu => "The graphics card could not be used.",
            Failure::Processor => "This PC's processor is too old for the speech engine.",
            Failure::Engine => {
                "The file could not be transcribed. The PC may be low on memory; a smaller \
                 model can help."
            }
        },
    }
}

fn explain_labelling(error: RunError) -> &'static str {
    match error {
        RunError::Failed(Failure::Model) => {
            "The speaker models could not be loaded. Delete them on the Models page and \
             download them again."
        }
        RunError::Failed(Failure::Engine) | RunError::Crashed => {
            "Labelling the speakers stopped unexpectedly. The PC may be low on memory: close \
             other programs and try again."
        }
        e => explain(e),
    }
}

/// About one thread per processor core, which is fastest for Whisper.
pub(crate) fn threads() -> u16 {
    let logical = thread::available_parallelism().map_or(2, |n| n.get());
    (logical / 2).clamp(1, 8) as u16
}

/// Windows "N" editions come without the parts that read media files.
pub(crate) fn media_support_installed() -> bool {
    !cfg!(windows)
        || std::env::var_os("SystemRoot").is_some_and(|root| {
            let system = PathBuf::from(root).join("System32");
            ["mfplat.dll", "mfreadwrite.dll"]
                .iter()
                .all(|dll| system.join(dll).is_file())
        })
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

fn load(dir: &Path) -> Vec<Entry> {
    let Ok(files) = fs::read_dir(dir) else {
        return Vec::new(); // nothing has been saved yet
    };
    files
        .filter_map(|file| {
            let path = file.ok()?.path();
            if path.extension()? != "json" {
                return None;
            }
            let entry = load_one(&path);
            if entry.is_none() {
                log::warn!("a saved transcript could not be read and was left alone");
            }
            entry
        })
        .collect()
}

/// Marks recordings among `entries` and adds those without a transcript.
fn recover(dir: &Path, entries: &mut Vec<Entry>) {
    let Ok(files) = fs::read_dir(dir) else {
        return; // nothing has been recorded yet
    };
    for path in files.filter_map(|file| Some(file.ok()?.path())) {
        let id = path
            .extension()
            .filter(|extension| *extension == "wav")
            .and_then(|_| path.file_stem()?.to_str()?.parse::<u64>().ok());
        let Some(id) = id else { continue };
        if let Some(entry) = entries.iter_mut().find(|e| e.job.id == id) {
            entry.job.recorded = true;
            entry.media = Some(path);
            continue;
        }
        let length = match repair(&path, SAMPLE_RATE) {
            Ok(Some(length)) => length,
            Ok(None) => continue,
            Err(e) => {
                log::warn!("a recording could not be recovered: {:?}", e.kind());
                continue;
            }
        };
        // `retry` replaces these options.
        let options = Options {
            tier: Tier::Fast,
            language: None,
            gpu: false,
        };
        let mut entry = waiting_entry(id, recording_name(id), path, &options);
        entry.job.recorded = true;
        entry.job.duration_ms = Some(length);
        entry.job.status = Status::Cancelled;
        entry.job.message = Some("Not transcribed yet.".into());
        entries.push(entry);
    }
}

fn load_one(path: &Path) -> Option<Entry> {
    if fs::metadata(path).ok()?.len() > MAX_FILE_BYTES {
        return None;
    }
    let saved: Saved = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
    let named_after_id = path.file_stem()?.to_str()? == saved.id.to_string();
    (saved.version == VERSION && named_after_id).then_some(Entry {
        job: Job {
            id: saved.id,
            name: saved.name,
            recorded: false,
            status: Status::Done,
            tier: saved.tier,
            language: saved.language,
            position_ms: 0,
            duration_ms: saved.duration_ms,
            gpu: saved.gpu,
            fell_back: false,
            message: saved.damaged_at_ms.map(damaged),
            sound: false, // set by `row`
            speakers: saved.speakers,
            labelling: None,
            speakers_message: None,
        },
        segments: saved.segments,
        media: saved.media,
        damaged_at_ms: saved.damaged_at_ms,
        source: None,
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::models::{ModelFile, catalog, speaker_files};
    use std::time::{Duration, Instant};

    /// Built by `cargo test` from `examples/fake_engine.rs`.
    fn fake_engine() -> PathBuf {
        let test = std::env::current_exe().unwrap();
        let name = format!("examples/fake_engine{}", std::env::consts::EXE_SUFFIX);
        // How deep the test itself lies depends on the version of Cargo.
        test.ancestors()
            .map(|dir| dir.join(&name))
            .find(|path| path.is_file())
            .expect("cargo test builds the examples")
    }

    pub struct Setup {
        pub dir: tempfile::TempDir,
        pub engines: Engines,
    }

    impl Setup {
        pub fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let cpu = fake_engine();
            // The fake behaves like the graphics build when named like it.
            let gpu = dir.path().join("gpu").join(cpu.file_name().unwrap());
            fs::create_dir_all(gpu.parent().unwrap()).unwrap();
            fs::copy(&cpu, &gpu).unwrap();
            fs::create_dir_all(dir.path().join("models")).unwrap();
            fs::write(dir.path().join("models/ggml-base.bin"), "model").unwrap();
            Self {
                dir,
                engines: Engines { cpu, gpu },
            }
        }

        pub fn models(&self) -> Models {
            let mut models = catalog();
            for m in &mut models {
                m.file.bytes = 5;
            }
            let speakers = speaker_files().map(|file| ModelFile { bytes: 5, ..file });
            Models::new(self.dir.path().join("models"), models, speakers)
        }

        fn open(&self) -> Jobs {
            let transcripts = self.dir.path().join("transcripts");
            let recordings = self.dir.path().join("recordings");
            Jobs::open(transcripts, recordings, self.engines.clone(), self.models())
        }

        /// A "media file" whose lines tell the fake engine what to do.
        fn file(&self, name: &str, script: &str) -> PathBuf {
            let path = self.dir.path().join(name);
            fs::write(&path, script).unwrap();
            path
        }
    }

    pub fn options(gpu: bool) -> Options {
        Options {
            tier: Tier::Fast,
            language: None,
            gpu,
        }
    }

    fn wait(jobs: &Jobs, until: impl Fn(&[Job]) -> bool) -> Vec<Job> {
        let deadline = Instant::now() + Duration::from_secs(20);
        loop {
            let list = jobs.list();
            if until(&list) {
                return list;
            }
            assert!(Instant::now() < deadline, "timed out: {list:?}");
            thread::sleep(Duration::from_millis(5));
        }
    }

    fn ended(list: &[Job]) -> bool {
        list.iter()
            .all(|j| !matches!(j.status, Status::Queued | Status::Running))
    }

    fn run_one(jobs: &Jobs, path: PathBuf, gpu: bool) -> Job {
        jobs.add(vec![path], &options(gpu)).unwrap();
        wait(jobs, ended).remove(0)
    }

    const HELLO: &str = "say 0 1000  Hello\nsay 1000 2000  world.\nlanguage en\ndone\n";

    #[test]
    fn names_and_texts_are_searched() {
        let setup = Setup::new();
        let jobs = setup.open();
        let long = format!(
            "say 0 1000 {} Größe\nsay 1000 2000  matters.{}\ndone\n",
            " word".repeat(50),
            " end".repeat(90)
        );
        let talk = run_one(&jobs, setup.file("Über uns.mp3", HELLO), false);
        let other = run_one(&jobs, setup.file("other.mp3", &long), false);
        let ids = |words: &str| jobs.search(words).iter().map(|m| m.id).collect::<Vec<_>>();
        assert_eq!(ids("O W"), [talk.id]); // across sections
        assert_eq!(ids("über"), [talk.id]);
        assert_eq!(ids("wor"), [other.id, talk.id]);
        assert!(ids(" ").is_empty() && ids("missing").is_empty());
        let found = jobs.search("GRÖSSE MATTERS");
        assert!(found.is_empty()); // ß has no simple lower case pair
        let excerpt = &jobs.search("größe matters")[0].excerpt;
        assert!(
            excerpt.starts_with("…word") && excerpt.ends_with('…'),
            "{excerpt}"
        );
        assert!(excerpt.contains("Größe matters."));
    }

    #[test]
    fn a_transcript_is_kept_edited_and_removed() {
        let setup = Setup::new();
        let jobs = setup.open();
        let job = run_one(&jobs, setup.file("talk.mp3", HELLO), false);
        assert_eq!(job.status, Status::Done);
        assert_eq!(job.language.as_deref(), Some("en"));
        assert_eq!(job.duration_ms, Some(2000));
        assert_eq!(jobs.segments(job.id).unwrap()[0].text, " Hello");
        assert_eq!(jobs.title(job.id).unwrap(), "talk");
        assert_eq!(setup.open().sound(job.id), jobs.sound(job.id));
        assert!(job.sound && jobs.sound(job.id).unwrap().is_file());

        jobs.edit(job.id, 0, "  Good\nmorning ").unwrap();
        assert!(jobs.edit(job.id, 2, "x").is_err());
        assert!(jobs.edit(job.id, 0, &"x".repeat(5001)).is_err());
        drop(jobs);

        let jobs = setup.open();
        assert_eq!(jobs.list().len(), 1);
        assert_eq!(jobs.segments(job.id).unwrap()[0].text, " Good morning");
        assert!(jobs.retry(job.id, &options(false)).is_err());
        jobs.remove(job.id).unwrap();
        assert!(jobs.list().is_empty());
        assert!(setup.open().list().is_empty());
    }

    const CONVERSATION: &str = "say 0 2000  Hello.\nsay 2000 4000  Hi. You?\n\
        say 4000 5000  Fine.\ndone\nspeakers-turn 0 2000 3\n\
        speakers-turn 2000 3000 1\nspeakers-turn 3000 5000 3\n";

    fn install_speakers(setup: &Setup) {
        for file in speaker_files() {
            fs::write(setup.dir.path().join("models").join(file.name), "model").unwrap();
        }
    }

    fn label(jobs: &Jobs, id: u64, people: Option<u8>) -> Job {
        jobs.label_speakers(id, people).unwrap();
        let list = wait(jobs, |l| l.iter().all(|j| j.labelling.is_none()));
        list.into_iter().find(|j| j.id == id).unwrap()
    }

    /// The text and the speaker's name of each section.
    fn spoken(jobs: &Jobs, id: u64) -> Vec<(String, String)> {
        let names = jobs.lock().find(id).unwrap().job.speakers.clone();
        let segments = jobs.segments(id).unwrap().into_iter();
        let named = segments.map(|s| {
            let name = s.speaker.map(|n| names[n].clone());
            (s.text.trim().to_owned(), name.unwrap_or_default())
        });
        named.collect()
    }

    #[test]
    fn speakers_are_labelled_renamed_corrected_and_kept() {
        let setup = Setup::new();
        let jobs = setup.open();
        let id = run_one(&jobs, setup.file("talk.mp3", CONVERSATION), false).id;
        assert!(jobs.label_speakers(id, None).is_err()); // no models yet
        install_speakers(&setup);
        let job = label(&jobs, id, None);
        assert_eq!(job.speakers, ["Person 1", "Person 2"]);
        let is = |jobs: &Jobs, expected: &[(&str, &str)]| {
            let spoken = spoken(jobs, id);
            let spoken: Vec<_> = spoken
                .iter()
                .map(|(a, b)| (a.as_str(), b.as_str()))
                .collect();
            assert_eq!(spoken, expected);
        };
        is(
            &jobs,
            &[
                ("Hello.", "Person 1"),
                ("Hi.", "Person 2"),
                ("You?", "Person 1"),
                ("Fine.", "Person 1"),
            ],
        );

        jobs.rename_speaker(id, 0, "  Anna\n B ").unwrap();
        assert!(jobs.rename_speaker(id, 0, " ").is_err());
        assert!(jobs.rename_speaker(id, 2, "x").is_err());
        assert!(jobs.rename_speaker(id, 0, &"x".repeat(61)).is_err());
        jobs.set_speaker(id, 2, 3, None).unwrap();
        assert!(jobs.set_speaker(id, 0, 9, Some(0)).is_err());
        assert!(jobs.set_speaker(id, 0, 0, Some(7)).is_err());
        drop(jobs);
        let jobs = setup.open();
        is(
            &jobs,
            &[
                ("Hello.", "Anna B"),
                ("Hi.", "Person 2"),
                ("You?", "Person 1"),
                ("Fine.", "Person 1"),
            ],
        );

        // The same name means the same person. People without text disappear.
        jobs.rename_speaker(id, 2, "Anna B").unwrap();
        jobs.set_speaker(id, 1, 1, Some(0)).unwrap();
        assert_eq!(jobs.list()[0].speakers, ["Anna B"]);
        assert!(spoken(&jobs, id).iter().all(|(_, name)| name == "Anna B"));

        assert_eq!(label(&jobs, id, Some(1)).speakers, ["Person 1"]);
        jobs.clear_speakers(id).unwrap();
        assert!(setup.open().list()[0].speakers.is_empty());
        assert!(
            jobs.segments(id)
                .unwrap()
                .iter()
                .all(|s| s.speaker.is_none())
        );
    }

    #[test]
    fn labelling_can_fail_or_be_cancelled_without_harm() {
        let setup = Setup::new();
        install_speakers(&setup);
        let jobs = setup.open();
        for (end, message) in [
            ("speakers-fail unreadable", Some("could not be opened")),
            ("speakers-crash", Some("stopped unexpectedly")),
            ("", Some("No voices")),
        ] {
            let file = setup.file("talk.mp3", &format!("{HELLO}{end}\n"));
            let id = run_one(&jobs, file, false).id;
            let job = label(&jobs, id, None);
            assert_eq!(job.status, Status::Done);
            let shown = job.speakers_message.unwrap_or_default();
            assert!(message.is_some_and(|m| shown.contains(m)), "{shown}");
            assert_eq!(jobs.segments(id).unwrap().len(), 2);
            jobs.remove(id).unwrap();
        }

        let file = setup.file("slow.mp3", &format!("{HELLO}speakers-wait\n"));
        let id = run_one(&jobs, file.clone(), false).id;
        let other = run_one(&jobs, file, false).id;
        jobs.label_speakers(id, None).unwrap();
        wait(&jobs, |l| {
            l[1].labelling.as_ref().is_some_and(|l| l.running)
        });
        jobs.label_speakers(other, None).unwrap();
        assert!(jobs.edit(id, 0, "x").is_err() && jobs.remove(id).is_err());
        jobs.cancel(other).unwrap();
        jobs.cancel(id).unwrap();
        let list = wait(&jobs, |l| l.iter().all(|j| j.labelling.is_none()));
        assert!(list.iter().all(|j| j.speakers_message.is_none()));
        assert!(wait_idle(&jobs));
        jobs.edit(id, 0, "x").unwrap();
    }

    #[test]
    fn text_before_a_damaged_place_is_kept_and_marked() {
        let setup = Setup::new();
        let jobs = setup.open();
        let script = "say 0 61000  Hello.\nfail unsupported\n";
        let job = run_one(&jobs, setup.file("cut.ogg", script), false);
        assert_eq!(job.status, Status::Done);
        assert!(job.message.as_deref().unwrap().contains("after 1:01."));
        assert_eq!(jobs.segments(job.id).unwrap().len(), 1);
        assert_eq!(setup.open().list()[0].message, job.message);
        assert!(!jobs.is_busy() || wait_idle(&jobs));

        let job = run_one(&jobs, setup.file("bad.ogg", "fail unsupported\n"), false);
        assert_eq!(job.status, Status::Failed);
    }

    /// The worker ends a moment after its last file.
    fn wait_idle(jobs: &Jobs) -> bool {
        let deadline = Instant::now() + Duration::from_secs(5);
        while jobs.is_busy() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(5));
        }
        !jobs.is_busy()
    }

    #[test]
    fn failures_are_explained_and_do_not_stop_the_queue() {
        let setup = Setup::new();
        let jobs = setup.open();
        let files = vec![
            setup.file("a.mp3", "fail noAudio\n"),
            setup.file("b.mp3", "say 0 1 half\ncrash\n"),
            setup.file("c.mp3", "nonsense\n"),
            setup.file("d.mp3", HELLO),
        ];
        jobs.add(files, &options(false)).unwrap();
        let list = wait(&jobs, ended);
        let of = |name: &str| list.iter().find(|j| j.name == name).unwrap();
        assert_eq!(
            of("a.mp3").message.as_deref(),
            Some("This file has no sound.")
        );
        for name in ["b.mp3", "c.mp3"] {
            assert_eq!(of(name).status, Status::Failed);
            assert!(jobs.segments(of(name).id).unwrap().is_empty());
        }
        assert_eq!(of("d.mp3").status, Status::Done);
    }

    #[test]
    fn the_processor_takes_over_when_the_graphics_card_fails() {
        let mut setup = Setup::new();
        for script in ["gpu-crash\n", "gpu-fail noGpu\n"] {
            let jobs = setup.open();
            let file = setup.file("a.mp3", &format!("say 0 1 x\n{script}{HELLO}"));
            let job = run_one(&jobs, file, true);
            assert_eq!(job.status, Status::Done);
            assert!(job.fell_back && job.gpu.is_none());
            // Nothing from the failed attempt is left over.
            assert_eq!(jobs.segments(job.id).unwrap().len(), 3);
            jobs.remove(job.id).unwrap();
        }
        setup.engines.gpu = "missing.exe".into();
        let jobs = setup.open();
        assert!(run_one(&jobs, setup.file("b.mp3", HELLO), true).fell_back);
    }

    #[test]
    fn a_working_graphics_card_is_reported() {
        let setup = Setup::new();
        let jobs = setup.open();
        let job = run_one(&jobs, setup.file("a.mp3", HELLO), true);
        assert_eq!(job.gpu.as_deref(), Some("Fake GPU"));
        assert!(!job.fell_back);
        // A problem with the file itself is not blamed on the card.
        let job = run_one(&jobs, setup.file("b.mp3", "fail unsupported\n"), true);
        assert!(job.status == Status::Failed && !job.fell_back);
    }

    #[test]
    fn running_and_waiting_files_can_be_cancelled_and_retried() {
        let setup = Setup::new();
        let jobs = setup.open();
        let slow = setup.file("slow.mp3", "say 0 1 x\nwait\n");
        let next = setup.file("next.mp3", HELLO);
        jobs.add(vec![slow.clone(), next], &options(false)).unwrap();
        let list = wait(&jobs, |l| l[1].status == Status::Running);
        let (next, running) = (list[0].id, list[1].id);
        assert!(jobs.remove(running).is_err());
        jobs.cancel(next).unwrap();
        jobs.cancel(running).unwrap();
        let list = wait(&jobs, ended);
        assert!(list.iter().all(|j| j.status == Status::Cancelled));

        fs::write(&slow, HELLO).unwrap();
        jobs.retry(running, &options(true)).unwrap();
        let list = wait(&jobs, ended);
        assert_eq!(list[1].status, Status::Done);
        assert!(list[1].gpu.is_some()); // the new options were used
        assert_eq!(list[0].status, Status::Cancelled);
    }

    #[test]
    fn a_missing_model_or_folder_is_explained() {
        let setup = Setup::new();
        let jobs = setup.open();
        let folder = setup.dir.path().to_owned();
        assert!(jobs.add(vec![folder], &options(false)).is_err());
        fs::remove_file(setup.dir.path().join("models/ggml-base.bin")).unwrap();
        let job = run_one(&jobs, setup.file("a.mp3", HELLO), false);
        assert!(job.message.unwrap().contains("no longer installed"));
    }

    /// What the recorder leaves behind when the app is closed unexpectedly.
    fn interrupted(path: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut bytes = b"RIFF".to_vec();
        bytes.resize(44 + 32_000, 0);
        fs::write(path, bytes).unwrap();
    }

    #[test]
    fn recordings_live_and_go_with_their_row() {
        let setup = Setup::new();
        let jobs = setup.open();
        let (id, path) = jobs.new_recording();
        interrupted(&path);
        jobs.add_recording(id, 1000, &options(false)).unwrap();
        let job = wait(&jobs, ended).remove(0);
        assert!(job.recorded && job.status == Status::Done);
        assert_eq!(jobs.title(id).unwrap(), job.name);
        assert!(job.name.starts_with("Recording 20"));
        assert_eq!(jobs.recording(id).unwrap(), path);

        let jobs = setup.open();
        assert_eq!(jobs.list().len(), 1);
        assert!(jobs.list()[0].recorded);
        jobs.remove(id).unwrap();
        assert!(!path.exists());

        // The user's own files stay, and cannot be exported as recordings.
        let own = setup.file("own.mp3", HELLO);
        let job = run_one(&jobs, own.clone(), false);
        assert!(jobs.recording(job.id).is_err());
        jobs.remove(job.id).unwrap();
        assert!(own.exists());
    }

    #[test]
    fn an_interrupted_recording_is_listed_and_can_be_transcribed() {
        let setup = Setup::new();
        let (id, path) = setup.open().new_recording();
        interrupted(&path);
        fs::write(path.with_file_name("notes.txt"), "not ours").unwrap();

        let jobs = setup.open();
        let list = jobs.list();
        assert_eq!((list.len(), list[0].id), (1, id));
        assert_eq!(list[0].duration_ms, Some(1000));
        assert!(list[0].message.is_some());
        assert!(jobs.new_recording().0 > id);
        jobs.retry(id, &options(false)).unwrap();
        assert_eq!(wait(&jobs, ended)[0].status, Status::Done);
    }

    /// Saved by the version before speaker labels.
    #[test]
    fn transcripts_without_speakers_still_open() {
        let setup = Setup::new();
        let dir = setup.dir.path().join("transcripts");
        fs::create_dir_all(&dir).unwrap();
        let saved = r#"{"version":1,"id":1,"name":"a.mp3","tier":"fast","language":"en",
            "durationMs":1000,"gpu":null,
            "segments":[{"startMs":0,"endMs":1000,"text":" Hello."}]}"#;
        fs::write(dir.join("1.json"), saved).unwrap();
        let (segments, speakers) = setup.open().transcript(1).unwrap();
        assert_eq!(segments[0].text, " Hello.");
        assert_eq!((segments[0].speaker, speakers.len()), (None, 0));
    }

    #[test]
    fn damaged_transcripts_are_left_alone() {
        let setup = Setup::new();
        let dir = setup.dir.path().join("transcripts");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("1.json"), "{ broken").unwrap();
        assert!(setup.open().list().is_empty());
        assert!(dir.join("1.json").exists());
    }
}
