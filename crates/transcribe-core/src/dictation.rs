//! Dictation: listen, turn the speech into text, and hand it to the program
//! the user was working in. The engine works while the user still speaks, so
//! little is left to do at the end. The sound is deleted as soon as the text is
//! there.

use crate::{
    engine::{Canceller, Engines, RunError, run_with_fallback},
    jobs::{Options, explain, media_support_installed, threads},
    models::Models,
};
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, PoisonError, mpsc},
    thread,
    time::{Duration, Instant},
};
use unmetered_desktop_core::recorder::{Problem, Recorder, Source};
use unmetered_transcribe_protocol::{END_OF_SOUND, Event, Request};

/// Ends a dictation that was forgotten.
const MAX_LENGTH: Duration = Duration::from_secs(10 * 60);
const UPDATE_EVERY: Duration = Duration::from_millis(80);
/// Long enough to start talking before a muted microphone is suspected.
const SILENT_AFTER_MS: u64 = 4000;
const SUCCESS_SHOWN: Duration = Duration::from_millis(1500);
const PROBLEM_SHOWN: Duration = Duration::from_secs(6);

/// What the overlay shows.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "phase",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum View {
    Hidden,
    Listening {
        elapsed_ms: u64,
        /// Loudness from 0 to 1.
        level: f32,
        /// Nothing has been heard for a while.
        silent: bool,
        /// The latest words. They can still change.
        words: String,
    },
    Writing {
        words: String,
    },
    Inserted {
        words: usize,
        /// The cursor was seen to be in a text field.
        sure: bool,
    },
    /// Not inserted, but ready for Ctrl+V.
    Copied {
        /// The first words, so the user knows what will be pasted.
        start: String,
    },
    Problem {
        message: String,
    },
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Delivery {
    Inserted,
    /// The program took the text, but may have no text field for it.
    Pasted,
    Copied,
    /// Neither worked, or it is not known. The text can still be copied later.
    Unknown,
}

/// What the engine has understood so far.
#[derive(Default)]
struct Heard {
    settled: String,
    /// What comes after that, as a guess.
    preview: String,
    /// Keep the words from the bar.
    hidden: bool,
}

impl Heard {
    fn add(&mut self, event: Event) {
        match event {
            Event::Segment(segment) => {
                self.settled.push_str(&segment.text);
                self.preview.clear();
            }
            Event::Preview { text } => self.preview = text,
            _ => {}
        }
    }

    fn words(&self) -> String {
        if self.hidden {
            return String::new();
        }
        end_of(&format!("{}{}", self.settled, self.preview))
    }
}

/// The parts that belong to the app's windows.
pub trait Host: Send + Sync + 'static {
    fn show(&self, target: isize, view: &View);
    /// Inserts the text into `target`, or else copies it.
    fn deliver(&self, target: isize, text: &str) -> Delivery;
}

/// Cheap to clone; all clones share the same state.
#[derive(Clone)]
pub struct Dictation {
    dir: Arc<Path>,
    engines: Arc<Engines>,
    models: Models,
    host: Arc<dyn Host>,
    recorder: Recorder,
    state: Arc<Mutex<State>>,
}

#[derive(Default)]
struct State {
    active: Option<Active>,
    /// Counts dictations, so an old one never hides a newer one.
    count: u64,
    /// Kept in memory only.
    last_text: Option<String>,
}

struct Active {
    ending: mpsc::Sender<Ending>,
    canceller: Arc<Canceller>,
}

#[derive(Clone, Copy, PartialEq)]
enum Ending {
    Finish,
    Cancel,
}

impl Dictation {
    /// Deletes sound that a crash may have left in `dir`.
    pub fn new(dir: PathBuf, engines: Engines, models: Models, host: Arc<dyn Host>) -> Self {
        if let Err(e) = fs::remove_dir_all(&dir)
            && e.kind() != std::io::ErrorKind::NotFound
        {
            log::warn!("deleting old dictation sound failed: {:?}", e.kind());
        }
        Self {
            dir: dir.into(),
            engines: engines.into(),
            models,
            host,
            recorder: crate::recorder(),
            state: Arc::default(),
        }
    }

    /// Starts listening for text that goes to `target`. Does nothing while a
    /// dictation is running. Never blocks. `live_words` shows the words while the
    /// user speaks.
    pub fn start(
        &self,
        target: isize,
        options: Result<Options, String>,
        live_words: bool,
        open: impl FnOnce() -> Result<Box<dyn Source>, Problem> + Send + 'static,
    ) {
        let mut state = self.lock();
        if state.active.is_some() {
            return;
        }
        let (ending, endings) = mpsc::channel();
        let canceller = Arc::new(Canceller::default());
        state.count += 1;
        let count = state.count;
        let this = self.clone();
        let cancel = canceller.clone();
        let spawned = thread::Builder::new()
            .name("dictate".into())
            .spawn(move || {
                let result = options.and_then(|options| {
                    this.dictate(target, &options, live_words, open, &endings, &cancel)
                });
                this.end(target, count, result);
            });
        if spawned.is_err() {
            log::error!("starting a dictation failed");
            return;
        }
        // The thread waits for the lock before it clears this.
        state.active = Some(Active { ending, canceller });
    }

    /// Ends listening and writes what was said.
    pub fn finish(&self) {
        if let Some(active) = &self.lock().active {
            let _ = active.ending.send(Ending::Finish);
        }
    }

    /// Ends the dictation without any text.
    pub fn cancel(&self) {
        if let Some(active) = &self.lock().active {
            active.canceller.cancel();
            let _ = active.ending.send(Ending::Cancel);
        }
    }

    /// Takes a finished message away before its time.
    pub fn dismiss(&self) {
        let state = self.lock();
        if state.active.is_none() {
            self.host.show(0, &View::Hidden);
        }
    }

    pub fn is_active(&self) -> bool {
        self.lock().active.is_some()
    }

    pub fn last_text(&self) -> Option<String> {
        self.lock().last_text.clone()
    }

    /// Returns the last thing to show, or an explanation for the user.
    fn dictate(
        &self,
        target: isize,
        options: &Options,
        live_words: bool,
        open: impl FnOnce() -> Result<Box<dyn Source>, Problem> + Send + 'static,
        endings: &mpsc::Receiver<Ending>,
        canceller: &Canceller,
    ) -> Result<View, String> {
        let sound = Sound(self.dir.join("dictation.wav"));
        let (send, receive) = mpsc::channel();
        self.recorder.start(sound.0.clone(), open, move |length| {
            let _ = send.send(length);
        })?;
        let words = Mutex::new(Heard {
            hidden: !live_words,
            ..Default::default()
        });
        let text = thread::scope(|scope| {
            let writing = scope.spawn(|| self.write(&sound.0, options, &words, canceller));
            let heard = self.listen(target, &words, endings);
            self.recorder.stop();
            let length = receive.recv().ok().flatten();
            let problem = match heard {
                None => None,
                Some(_) if length.is_none() => {
                    let notice = self.recorder.status().notice;
                    Some(notice.unwrap_or_else(|| "Nothing was recorded.".into()))
                }
                Some(false) => {
                    Some("No sound was heard. Check that the microphone is not muted.".into())
                }
                Some(true) => {
                    canceller.send_last(END_OF_SOUND);
                    let words = lock(&words).words();
                    self.host.show(target, &View::Writing { words });
                    return match writing.join().unwrap_or(Err(RunError::Crashed)) {
                        Err(RunError::Cancelled) => Ok(None),
                        result => result.map(Some).map_err(|e| explain(e).to_owned()),
                    };
                }
            };
            // Otherwise the scope would wait forever for more sound.
            canceller.cancel();
            problem.map_or(Ok(None), Err)
        })?;
        drop(sound);
        let Some(text) = text else {
            return Ok(View::Hidden);
        };
        if text.is_empty() {
            return Err("No speech was recognized.".into());
        }
        let words = text.split_whitespace().count();
        self.lock().last_text = Some(text.clone());
        Ok(match self.host.deliver(target, &text) {
            Delivery::Inserted => View::Inserted { words, sure: true },
            Delivery::Pasted => View::Inserted { words, sure: false },
            Delivery::Copied => View::Copied {
                start: start_of(&text),
            },
            Delivery::Unknown => View::Problem {
                message: "The text may not have arrived. You can copy it from the tray icon."
                    .into(),
            },
        })
    }

    /// Returns whether there was any sound, or `None` when cancelled.
    fn listen(
        &self,
        target: isize,
        words: &Mutex<Heard>,
        endings: &mpsc::Receiver<Ending>,
    ) -> Option<bool> {
        let began = Instant::now();
        let mut heard = false;
        loop {
            if let Some(now) = self.recorder.status().recording {
                heard |= now.heard;
                let view = View::Listening {
                    elapsed_ms: now.elapsed_ms,
                    level: now.level,
                    silent: !heard && now.elapsed_ms > SILENT_AFTER_MS,
                    words: lock(words).words(),
                };
                self.host.show(target, &view);
            } else {
                return Some(heard); // the microphone was lost
            }
            match endings.recv_timeout(UPDATE_EVERY) {
                Ok(Ending::Cancel) => return None,
                Err(mpsc::RecvTimeoutError::Timeout) if began.elapsed() < MAX_LENGTH => {}
                _ => {
                    let last = self.recorder.status().recording;
                    return Some(heard || last.is_some_and(|now| now.heard));
                }
            }
        }
    }

    /// Runs from the start of the recording until shortly after its end.
    fn write(
        &self,
        sound: &Path,
        options: &Options,
        words: &Mutex<Heard>,
        canceller: &Canceller,
    ) -> Result<String, RunError> {
        let Some(model) = self.models.installed_path(options.tier) else {
            return Err(RunError::Failed(
                unmetered_transcribe_protocol::Failure::Model,
            ));
        };
        if !media_support_installed() {
            return Err(RunError::NotStarted);
        }
        let request = Request {
            model,
            media: sound.to_owned(),
            language: options.language.clone(),
            threads: threads(),
            live: true,
            preview: !lock(words).hidden,
        };
        run_with_fallback(
            &self.engines,
            options.gpu,
            &request,
            canceller,
            |_| {
                let mut words = lock(words);
                words.settled.clear();
                words.preview.clear();
            },
            |event| lock(words).add(event),
        )?;
        Ok(lock(words).settled.trim().to_owned())
    }

    fn end(&self, target: isize, count: u64, result: Result<View, String>) {
        let view = result.unwrap_or_else(|message| View::Problem { message });
        let shown = match view {
            View::Hidden => Duration::ZERO,
            View::Inserted { sure: true, .. } => SUCCESS_SHOWN,
            _ => PROBLEM_SHOWN,
        };
        {
            // Held while showing, so a new dictation cannot be painted over.
            let mut state = self.lock();
            state.active = None;
            self.host.show(target, &view);
        }
        if view == View::Hidden {
            return;
        }
        thread::sleep(shown);
        let state = self.lock();
        if state.active.is_none() && state.count == count {
            self.host.show(target, &View::Hidden);
        }
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        lock(&self.state)
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// More than fits on the bar, which shows the last lines. The start moves only
/// once in a while, so that the lines do not shift with every word.
fn end_of(text: &str) -> String {
    const STEP: usize = 200;
    let text = text.trim();
    let skipped = (text.chars().count() / STEP).saturating_sub(1) * STEP;
    if skipped == 0 {
        return text.to_owned();
    }
    let from = text.char_indices().nth(skipped).map_or(0, |(at, _)| at);
    let rest = &text[from..];
    // Languages without spaces are cut between any two characters.
    let word = rest
        .char_indices()
        .take(40)
        .find(|(_, c)| c.is_whitespace());
    word.map_or(rest, |(at, _)| &rest[at..])
        .trim_start()
        .to_owned()
}

/// What fits on one line of the bar.
fn start_of(text: &str) -> String {
    const LENGTH: usize = 60;
    match text.char_indices().nth(LENGTH) {
        Some((end, _)) => format!("{}…", text[..end].trim_end()),
        None => text.to_owned(),
    }
}

/// The recorded sound, deleted however the dictation ends.
struct Sound(PathBuf);

impl Drop for Sound {
    fn drop(&mut self) {
        if let Err(e) = fs::remove_file(&self.0)
            && e.kind() != std::io::ErrorKind::NotFound
        {
            log::error!("deleting dictation sound failed: {:?}", e.kind());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::jobs::tests::{Setup, options};

    struct Tone(i16);
    impl Source for Tone {
        fn name(&self) -> String {
            "Test microphone".into()
        }
        fn read(&mut self, out: &mut Vec<i16>) -> Result<(), Problem> {
            out.extend([self.0; 320]);
            Ok(())
        }
    }
    fn loud() -> Result<Box<dyn Source>, Problem> {
        Ok(Box::new(Tone(8000)))
    }
    fn muted() -> Result<Box<dyn Source>, Problem> {
        Ok(Box::new(Tone(0)))
    }

    struct FakeHost {
        delivery: Delivery,
        views: Mutex<Vec<View>>,
        texts: Mutex<Vec<(isize, String)>>,
    }
    impl Host for FakeHost {
        fn show(&self, _: isize, view: &View) {
            self.views.lock().unwrap().push(view.clone());
        }
        fn deliver(&self, target: isize, text: &str) -> Delivery {
            self.texts.lock().unwrap().push((target, text.into()));
            self.delivery
        }
    }

    fn new(setup: &Setup, delivery: Delivery) -> (Dictation, Arc<FakeHost>) {
        let host = Arc::new(FakeHost {
            delivery,
            views: Mutex::default(),
            texts: Mutex::default(),
        });
        let dictation = Dictation::new(
            setup.dir.path().join("dictation"),
            setup.engines.clone(),
            setup.models(),
            host.clone(),
        );
        (dictation, host)
    }

    fn wait(until: impl Fn() -> bool) {
        let deadline = Instant::now() + Duration::from_secs(20);
        while !until() {
            assert!(Instant::now() < deadline, "timed out");
            thread::sleep(Duration::from_millis(5));
        }
    }

    fn listening(host: &FakeHost) -> bool {
        let views = host.views.lock().unwrap();
        matches!(views.last(), Some(View::Listening { level, .. }) if *level > 0.0)
    }

    fn last(host: &FakeHost) -> View {
        host.views.lock().unwrap().last().cloned().unwrap()
    }

    fn sound_is_gone(setup: &Setup) -> bool {
        !setup.dir.path().join("dictation/dictation.wav").exists()
    }

    #[test]
    fn speech_reaches_the_window_it_began_in() {
        let setup = Setup::new();
        let (dictation, host) = new(&setup, Delivery::Inserted);
        dictation.start(7, Ok(options(true)), true, loud);
        dictation.start(8, Ok(options(true)), true, loud); // ignored
        wait(|| listening(&host));
        dictation.finish();
        wait(|| !dictation.is_active());
        assert_eq!(
            last(&host),
            View::Inserted {
                words: 2,
                sure: true
            }
        );
        assert!(
            host.views
                .lock()
                .unwrap()
                .iter()
                .any(|view| { matches!(view, View::Writing { .. }) })
        );
        let texts = host.texts.lock().unwrap().clone();
        assert_eq!(texts, [(7, "Recorded words.".to_owned())]);
        assert_eq!(dictation.last_text().as_deref(), Some("Recorded words."));
        assert!(sound_is_gone(&setup));
        wait(|| last(&host) == View::Hidden);
    }

    #[test]
    fn a_failing_graphics_card_loses_and_repeats_nothing() {
        let setup = Setup::new();
        let (dictation, host) = new(&setup, Delivery::Inserted);
        let crashes = Options {
            language: Some("xx".into()),
            ..options(true)
        };
        dictation.start(7, Ok(crashes), true, loud);
        wait(|| listening(&host));
        thread::sleep(Duration::from_millis(300));
        dictation.finish();
        wait(|| !dictation.is_active());
        let texts = host.texts.lock().unwrap().clone();
        assert_eq!(texts, [(7, "Recorded words.".to_owned())]);
    }

    #[test]
    fn words_are_shown_while_listening_unless_turned_off() {
        let setup = Setup::new();
        for live_words in [true, false] {
            let (dictation, host) = new(&setup, Delivery::Inserted);
            dictation.start(7, Ok(options(false)), live_words, loud);
            let shown = || {
                matches!(
                    host.views.lock().unwrap().last(),
                    Some(View::Listening { words, .. }) if words == "Recorded worlds"
                )
            };
            if live_words {
                wait(shown);
            } else {
                wait(|| listening(&host));
                thread::sleep(Duration::from_millis(500));
            }
            dictation.finish();
            wait(|| !dictation.is_active());
            // The guess itself is never inserted.
            assert_eq!(host.texts.lock().unwrap()[0].1, "Recorded words.");
            let seen = host.views.lock().unwrap().iter().any(|view| match view {
                View::Listening { words, .. } | View::Writing { words } => !words.is_empty(),
                _ => false,
            });
            assert_eq!(seen, live_words);
        }
    }

    #[test]
    fn the_bar_gets_only_the_end_of_a_long_text() {
        assert_eq!(end_of(" Short text. "), "Short text.");
        let long = "word ".repeat(400);
        let (one, two) = (end_of(&long[..1500]), end_of(&long[..1520]));
        assert!(one.len() < 420 && one.starts_with("word"));
        assert!(two.starts_with(&one)); // the start stays in place
        assert!(end_of(&"字".repeat(1000)).chars().count() <= 400);
    }

    #[test]
    fn cancelling_leaves_nothing() {
        let setup = Setup::new();
        let (dictation, host) = new(&setup, Delivery::Inserted);
        dictation.start(7, Ok(options(false)), true, loud);
        wait(|| listening(&host));
        dictation.cancel();
        wait(|| !dictation.is_active());
        assert_eq!(last(&host), View::Hidden);
        assert!(host.texts.lock().unwrap().is_empty() && sound_is_gone(&setup));
        assert!(dictation.last_text().is_none());
    }

    #[test]
    fn problems_are_explained() {
        let setup = Setup::new();
        let (dictation, host) = new(&setup, Delivery::Inserted);
        let problem = || match last(&host) {
            View::Problem { message } => message,
            other => panic!("{other:?}"),
        };
        dictation.start(7, Err("No model.".into()), true, loud);
        wait(|| !dictation.is_active());
        assert_eq!(problem(), "No model.");

        dictation.start(7, Ok(options(false)), true, || Err(Problem::NoMicrophone));
        wait(|| !dictation.is_active());
        assert!(problem().contains("No microphone"));

        // Nothing is written for silence, from which Whisper might invent words.
        dictation.start(7, Ok(options(false)), true, muted);
        wait(|| matches!(last(&host), View::Listening { elapsed_ms, .. } if elapsed_ms > 0));
        dictation.finish();
        wait(|| !dictation.is_active());
        assert!(problem().contains("No sound"));
        assert!(host.texts.lock().unwrap().is_empty() && sound_is_gone(&setup));
    }

    #[test]
    fn undelivered_text_can_still_be_copied() {
        let setup = Setup::new();
        let copied = View::Copied {
            start: "Recorded words.".into(),
        };
        let pasted = View::Inserted {
            words: 2,
            sure: false,
        };
        for (delivery, expected) in [
            (Delivery::Copied, Some(copied)),
            (Delivery::Pasted, Some(pasted)),
            (Delivery::Unknown, None),
        ] {
            let (dictation, host) = new(&setup, delivery);
            dictation.start(7, Ok(options(false)), true, loud);
            wait(|| listening(&host));
            dictation.finish();
            wait(|| !dictation.is_active());
            match expected {
                Some(view) => assert_eq!(last(&host), view),
                None => assert!(matches!(last(&host), View::Problem { .. })),
            }
            assert!(dictation.last_text().is_some());
        }
    }

    #[test]
    fn only_the_start_of_a_long_text_is_shown() {
        assert_eq!(start_of("Grüße"), "Grüße");
        let start = start_of(&"ü".repeat(61));
        assert_eq!(start, format!("{}…", "ü".repeat(60)));
    }

    #[test]
    fn sound_left_by_a_crash_is_deleted_at_the_start() {
        let setup = Setup::new();
        let dir = setup.dir.path().join("dictation");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("dictation.wav"), "sound").unwrap();
        let _dictation = new(&setup, Delivery::Inserted);
        assert!(sound_is_gone(&setup));
    }
}
