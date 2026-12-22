//! The user's own voices: a short sample each, cloned from a person or made
//! from a description. Everything stays on this PC until the user deletes it.
//! New samples are drafts, which are gone when they are not saved.

use crate::{
    models::ModelId,
    now_ms, remove,
    voices::{Origin, Voice},
};
use serde::{Deserialize, Serialize};
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
};
use unmetered_desktop_core::store::write_atomic;
use unmetered_speak_protocol::{SAMPLE_RATE, wav};

/// The format of saved voices.
const VERSION: u32 = 1;
const PREFIX: &str = "mine-";
const SECOND: usize = SAMPLE_RATE as usize;
/// In seconds of speech.
const SHORTEST: usize = 3;
const LONGEST: usize = 20;
/// How much of a long sample may be dropped to end it in a pause.
const SEARCH: usize = 5;
const MAX_NAME_CHARS: usize = 60;
const MAX_SAID_CHARS: usize = 1000;
const MAX_FILE_BYTES: u64 = 64 * 1024;
/// Anything quieter (about -40 dB) counts as silence.
const AUDIBLE: u16 = 330;

/// The models that can speak in an own voice, best first.
pub const MODELS: &[ModelId] = &[ModelId::Cloning, ModelId::CloningSmall, ModelId::Languages];

/// A sample that is not saved yet.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub id: u64,
    pub duration_ms: u64,
    #[serde(skip)]
    description: Option<String>,
    #[serde(skip)]
    said: Option<String>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Saved {
    version: u32,
    id: u64,
    name: String,
    duration_ms: u64,
    /// `None` for the voice of a person.
    description: Option<String>,
    said: Option<String>,
}

/// Cheap to clone; all clones share the same state.
#[derive(Clone)]
pub struct OwnVoices {
    dir: Arc<Path>,
    state: Arc<Mutex<State>>,
}

#[derive(Default)]
struct State {
    /// Newest first.
    voices: Vec<Saved>,
    drafts: Vec<Draft>,
    last_id: u64,
}

impl OwnVoices {
    /// Files that cannot be read are left alone and not listed.
    pub fn open(dir: PathBuf) -> Self {
        let voices = load(&dir);
        let this = Self {
            dir: dir.into(),
            state: Arc::new(Mutex::new(State {
                last_id: voices.first().map_or(0, |v| v.id),
                voices,
                ..Default::default()
            })),
        };
        this.clear_drafts();
        this
    }

    /// Newest first.
    pub fn list(&self) -> Vec<Voice> {
        self.lock().voices.iter().map(voice).collect()
    }

    pub fn find(&self, id: &str) -> Option<Voice> {
        self.get(id).map(|v| voice(&v))
    }

    /// The sound to imitate, and the words in it if they are known.
    pub fn sample(&self, id: &str) -> Option<(PathBuf, Option<String>)> {
        let voice = self.get(id)?;
        Some((self.file(voice.id, "wav"), voice.said))
    }

    fn get(&self, id: &str) -> Option<Saved> {
        let id: u64 = id.strip_prefix(PREFIX)?.parse().ok()?;
        self.lock().voices.iter().find(|v| v.id == id).cloned()
    }

    pub fn delete(&self, id: &str) -> Result<(), String> {
        let id = self.get(id).ok_or("This voice does not exist.")?.id;
        // The sound first: without it the rest is not listed again.
        for extension in ["wav", "json"] {
            remove(&self.file(id, extension)).map_err(|e| {
                log::error!("deleting a voice failed: {:?}", e.kind());
                "The voice could not be deleted. Another program may be using it."
            })?;
        }
        self.lock().voices.retain(|v| v.id != id);
        Ok(())
    }

    /// Where a recording goes until it becomes a draft.
    pub fn recording_file(&self) -> PathBuf {
        self.drafts_dir().join("recording.wav")
    }

    /// Makes a draft from what a person said, in `SAMPLE_RATE`.
    pub fn add_sample(&self, samples: &[i16]) -> Result<Draft, String> {
        let samples = tidy(samples)?;
        let (id, path) = self.new_draft().map_err(disk)?;
        wav::write(&path, &samples).map_err(disk)?;
        Ok(self.keep(Draft {
            id,
            duration_ms: samples.len() as u64 * 1000 / u64::from(SAMPLE_RATE),
            description: None,
            said: None,
        }))
    }

    /// The file does not exist yet.
    pub(crate) fn new_draft(&self) -> io::Result<(u64, PathBuf)> {
        fs::create_dir_all(self.drafts_dir())?;
        let mut state = self.lock();
        state.last_id = now_ms().max(state.last_id + 1);
        Ok((state.last_id, self.draft_path(state.last_id)))
    }

    /// Lists a file made by the engine as a draft.
    pub(crate) fn add_described(
        &self,
        id: u64,
        duration_ms: u64,
        description: &str,
        said: &str,
    ) -> Draft {
        self.keep(Draft {
            id,
            duration_ms,
            description: Some(description.into()),
            said: Some(said.into()),
        })
    }

    fn keep(&self, draft: Draft) -> Draft {
        self.lock().drafts.push(draft.clone());
        draft
    }

    pub fn draft_file(&self, id: u64) -> Option<PathBuf> {
        let known = self.lock().drafts.iter().any(|d| d.id == id);
        known.then(|| self.draft_path(id))
    }

    /// `said` is ignored for described voices, whose words are known.
    pub fn save(&self, draft: u64, name: &str, said: &str) -> Result<Voice, String> {
        let found = self.lock().drafts.iter().find(|d| d.id == draft).cloned();
        let draft = found.ok_or("This sample no longer exists. Make a new one.")?;
        let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
        let said = said.split_whitespace().collect::<Vec<_>>().join(" ");
        if name.is_empty() || name.chars().count() > MAX_NAME_CHARS {
            return Err(format!("A name needs 1 to {MAX_NAME_CHARS} characters."));
        }
        if said.chars().count() > MAX_SAID_CHARS {
            return Err("The text is longer than what fits into the sample.".into());
        }
        let saved = Saved {
            version: VERSION,
            id: draft.id,
            name,
            duration_ms: draft.duration_ms,
            description: draft.description,
            said: draft.said.or(Some(said).filter(|s| !s.is_empty())),
        };
        // The sound first: one alone is removed at the next start.
        let write = || {
            fs::rename(self.draft_path(draft.id), self.file(draft.id, "wav"))?;
            write_atomic(&self.file(draft.id, "json"), &serde_json::to_vec(&saved)?)
        };
        write().map_err(disk)?;
        let voice = voice(&saved);
        let mut state = self.lock();
        state.drafts.retain(|d| d.id != draft.id);
        state.voices.insert(0, saved);
        Ok(voice)
    }

    pub fn clear_drafts(&self) {
        self.lock().drafts.clear();
        match fs::remove_dir_all(self.drafts_dir()) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => {
                log::warn!("removing unused samples failed: {:?}", e.kind());
            }
            _ => {}
        }
    }

    fn drafts_dir(&self) -> PathBuf {
        self.dir.join("drafts")
    }

    fn draft_path(&self, id: u64) -> PathBuf {
        self.drafts_dir().join(format!("{id}.wav"))
    }

    fn file(&self, id: u64, extension: &str) -> PathBuf {
        self.dir.join(format!("{id}.{extension}"))
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

fn voice(saved: &Saved) -> Voice {
    let (about, origin) = match &saved.description {
        Some(description) => (format!("“{description}”"), Origin::Described),
        None => {
            let seconds = (saved.duration_ms + 500) / 1000;
            (format!("From a {seconds} second sample"), Origin::Cloned)
        }
    };
    Voice {
        id: format!("{PREFIX}{}", saved.id).into(),
        name: saved.name.clone().into(),
        about: about.into(),
        models: MODELS,
        origin,
    }
}

/// Removes silence around the speech, ends a long sample in a pause, and makes
/// a quiet one louder.
fn tidy(samples: &[i16]) -> Result<Vec<i16>, String> {
    const MARGIN: usize = SECOND / 10;
    let loud = |s: &i16| s.unsigned_abs() >= AUDIBLE;
    let first = samples.iter().position(loud);
    let (Some(first), Some(last)) = (first, samples.iter().rposition(loud)) else {
        return Err("There is no sound in this sample. Check the microphone or the file.".into());
    };
    let end = (last + MARGIN).min(samples.len());
    let mut speech = &samples[first.saturating_sub(MARGIN)..end];
    if speech.len() > LONGEST * SECOND {
        speech = &speech[..pause(&speech[..LONGEST * SECOND])];
    }
    if speech.len() < SHORTEST * SECOND {
        return Err(format!(
            "This sample is too short. At least {SHORTEST} seconds of speech are needed."
        ));
    }
    let peak = speech.iter().map(|s| s.unsigned_abs()).max().unwrap_or(1);
    let gain = (0.7 * 32768.0 / f32::from(peak)).clamp(1.0, 8.0);
    let louder = |s: &i16| (f32::from(*s) * gain) as i16;
    Ok(speech.iter().map(louder).collect())
}

/// The middle of the quietest moment near the end.
fn pause(samples: &[i16]) -> usize {
    const WINDOW: usize = SECOND / 5;
    let energy = |at: usize| -> i64 {
        let window = &samples[at..at + WINDOW];
        window.iter().map(|s| i64::from(*s).pow(2)).sum()
    };
    let from = samples.len().saturating_sub(SEARCH * SECOND);
    (from..samples.len().saturating_sub(WINDOW))
        .step_by(WINDOW / 4)
        .min_by_key(|at| energy(*at))
        .map_or(samples.len(), |at| at + WINDOW / 2)
}

fn load(dir: &Path) -> Vec<Saved> {
    let Ok(files) = fs::read_dir(dir) else {
        return Vec::new(); // there are none yet
    };
    let mut voices = Vec::new();
    for path in files.filter_map(|f| Some(f.ok()?.path())) {
        let name = path.file_stem().and_then(|n| n.to_str());
        if name.is_none_or(|n| n.parse::<u64>().is_err()) {
            continue; // not made by this app
        }
        match path.extension().and_then(|e| e.to_str()) {
            // The app ended while it was being saved.
            Some("wav") if !path.with_extension("json").exists() => _ = remove(&path),
            Some("json") => match read(&path) {
                Some(voice) if path.with_extension("wav").is_file() => voices.push(voice),
                Some(_) => {}
                None => log::warn!("a saved voice could not be read"),
            },
            _ => {}
        }
    }
    voices.sort_by_key(|v| std::cmp::Reverse(v.id));
    voices
}

fn read(path: &Path) -> Option<Saved> {
    if fs::metadata(path).ok()?.len() > MAX_FILE_BYTES {
        return None;
    }
    let saved: Saved = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
    let named = path.file_stem()?.to_str()? == saved.id.to_string();
    (saved.version == VERSION && named).then_some(saved)
}

fn disk(error: io::Error) -> String {
    log::error!("saving a voice failed: {:?}", error.kind());
    "The voice could not be saved. Check that the disk is not full.".into()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A tone with a short pause after `pause_at` seconds.
    fn tone(seconds: usize, pause_at: usize) -> Vec<i16> {
        let quiet = pause_at * SECOND..pause_at * SECOND + SECOND / 2;
        let wave = |i: usize| {
            if (i / 50).is_multiple_of(2) {
                4000
            } else {
                -4000
            }
        };
        (0..seconds * SECOND)
            .map(|i| if quiet.contains(&i) { 0 } else { wave(i) })
            .collect()
    }

    #[test]
    fn a_sample_becomes_a_voice_that_survives_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let voices = OwnVoices::open(dir.path().into());
        let draft = voices.add_sample(&tone(5, 2)).unwrap();
        let unused = voices.add_sample(&tone(4, 2)).unwrap();
        assert_eq!(draft.duration_ms, 5000);
        assert!(voices.draft_file(draft.id).unwrap().is_file());
        assert!(voices.list().is_empty());
        assert!(voices.save(draft.id, "  ", "").is_err());
        let saved = voices.save(draft.id, " My  voice ", "Hello\nthere.");
        let saved = saved.unwrap();
        assert_eq!(saved.name, "My voice");
        assert_eq!(saved.about, "From a 5 second sample");
        assert!(voices.save(draft.id, "Again", "").is_err());

        let again = OwnVoices::open(dir.path().into());
        assert!(again.draft_file(unused.id).is_none() && !again.drafts_dir().exists());
        assert_eq!(again.list().len(), 1);
        let (sample, said) = again.sample(&saved.id).unwrap();
        assert_eq!(wav::read(&sample).unwrap().len(), 5 * SECOND);
        assert_eq!(said.as_deref(), Some("Hello there."));
        again.delete(&saved.id).unwrap();
        assert!(again.find(&saved.id).is_none() && again.delete(&saved.id).is_err());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[test]
    fn described_voices_keep_their_description() {
        let dir = tempfile::tempdir().unwrap();
        let voices = OwnVoices::open(dir.path().into());
        let (id, path) = voices.new_draft().unwrap();
        fs::write(path, "sound").unwrap();
        voices.add_described(id, 4000, "Old and calm", "Known words.");
        let voice = voices.save(id, "Old", "ignored").unwrap();
        assert_eq!(voice.about, "“Old and calm”");
        let said = voices.sample(&voice.id).unwrap().1;
        assert_eq!(said.as_deref(), Some("Known words."));
    }

    #[test]
    fn samples_are_trimmed_cut_in_a_pause_and_made_louder() {
        let mut long = vec![0; 2 * SECOND];
        long.extend(tone(40, 17));
        let tidied = tidy(&long).unwrap();
        // 17.25 s is the middle of the pause, and 0.1 s of silence is kept.
        assert!(tidied.len().abs_diff(17 * SECOND + SECOND * 35 / 100) < SECOND / 4);
        assert!(tidied.iter().max().unwrap() > &20_000);
        assert!(tidy(&tone(2, 1)).unwrap_err().contains("too short"));
        assert!(tidy(&[10; 5 * SECOND]).unwrap_err().contains("no sound"));
        assert!(tidy(&[]).is_err());
    }

    #[test]
    fn leftovers_are_removed_and_unknown_files_are_kept() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["5.wav", "6.json", "notes.json", "holiday.wav"] {
            fs::write(dir.path().join(name), "{}").unwrap();
        }
        assert!(OwnVoices::open(dir.path().into()).list().is_empty());
        assert!(!dir.path().join("5.wav").exists());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 3);
    }
}
