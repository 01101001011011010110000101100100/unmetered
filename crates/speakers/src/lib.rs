//! Finds out who speaks when in a recording. Everything runs on this PC, on
//! the processor. It does not know names: people are numbered in the order in
//! which they first speak.
//!
//! Two small models do the listening. The caller downloads and checks them:
//!
//! - who speaks in each window of ten seconds: pyannote segmentation 3.0 (MIT)
//! - a fingerprint of a voice: WeSpeaker CAM++ (Apache-2.0)
//!
//! ```no_run
//! # fn main() -> Result<(), Box<dyn std::error::Error>> {
//! use unmetered_speakers::{Listener, Models};
//!
//! let models = Models::load(&std::fs::read("turns.onnx")?, &std::fs::read("voices.onnx")?)?;
//! let mut listener = Listener::new(&models, 4);
//! listener.hear(&[0.0; 16_000])?; // 16 kHz, mono, as often as needed
//! for turn in listener.finish(None)? {
//!     println!("{} ms: person {}", turn.start_ms, turn.speaker + 1);
//! }
//! # Ok(()) }
//! ```

mod features;
mod group;
mod kernels;
mod onnx;
mod run;
mod tensor;

use features::{BANDS, Features};
use group::{Voice, group, unit};
use run::Model;
use std::{fmt, ops::Range};
use tensor::Tensor;

/// Samples in a second of the sound that this crate expects.
pub const RATE: usize = 16_000;

/// The first model hears this much at once, ...
const WINDOW: usize = 10 * RATE;
/// ... and then moves on by this much.
const STEP: usize = RATE * 5 / 2;
/// It tells apart this many voices in a window.
const VOICES: usize = 3;
/// What its seven answers mean: who speaks, one bit for each voice.
const ANSWERS: [u8; 7] = [0b000, 0b001, 0b010, 0b100, 0b011, 0b101, 0b110];
/// Shorter speech says too little about a voice.
const SHORTEST: usize = RATE * 3 / 10;
/// With less than this alone, the parts with other voices are used too.
const ENOUGH_ALONE: usize = RATE / 2;
/// Turns are exact to this many milliseconds.
const FRAME_MS: usize = 10;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    /// A model file is damaged or is not one of the two models.
    Model(&'static str),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        let Self::Model(what) = self;
        write!(f, "the speaker model cannot be used: {what}")
    }
}

impl std::error::Error for Error {}

/// One person speaks. Turns of different people can overlap.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Turn {
    pub start_ms: u64,
    pub end_ms: u64,
    /// Counted from 0, in the order in which people first speak.
    pub speaker: usize,
}

pub struct Models {
    turns: Model,
    voices: Model,
    features: Features,
}

impl Models {
    /// Takes the contents of the two model files.
    pub fn load(turns: &[u8], voices: &[u8]) -> Result<Self, Error> {
        Ok(Self {
            turns: Model::load(turns)?,
            voices: Model::load(voices)?,
            features: Features::new(),
        })
    }

    fn listen(&self, sound: &[f32]) -> Result<Heard, Error> {
        let mut padded = sound.to_vec();
        padded.resize(WINDOW, 0.0);
        let answers = self
            .turns
            .run(Tensor::floats(vec![1, 1, WINDOW], padded)?)?;
        let &[1, frames, 7] = &answers.shape[..] else {
            return Err(Error::Model("unexpected answer"));
        };
        let speaking: Vec<u8> = answers
            .f()?
            .chunks(7)
            .map(|scores| {
                let best = (0..7).max_by(|&a, &b| scores[a].total_cmp(&scores[b]));
                ANSWERS[best.unwrap_or(0)]
            })
            .collect();
        let samples = |frame: usize| (frame * WINDOW / frames).min(sound.len());
        let mut prints = Vec::new();
        for voice in 0..VOICES {
            let bit = 1 << voice;
            let parts = |wanted: &dyn Fn(u8) -> bool| -> Vec<Range<usize>> {
                let heard = (0..frames).filter(|&f| wanted(speaking[f]));
                heard.map(|f| samples(f)..samples(f + 1)).collect()
            };
            let all = parts(&|s| s & bit != 0);
            if length(&all) < SHORTEST {
                continue;
            }
            let alone = parts(&|s| s == bit);
            let seconds = length(&alone) as f32 / RATE as f32;
            let used = if length(&alone) < ENOUGH_ALONE {
                all
            } else {
                alone
            };
            let used: Vec<f32> = used.into_iter().flat_map(|r| &sound[r]).copied().collect();
            let features = self.features.of(&used);
            let input = Tensor::floats(vec![1, features.len() / BANDS, BANDS], features)?;
            let print = unit(self.voices.run(input)?.f()?.to_vec());
            if print.iter().all(|v| v.is_finite()) {
                prints.push((voice, seconds, print));
            }
        }
        Ok(Heard { speaking, prints })
    }
}

fn length(parts: &[Range<usize>]) -> usize {
    parts.iter().map(Range::len).sum()
}

/// What one window says.
struct Heard {
    /// For each moment, a bit for each voice.
    speaking: Vec<u8>,
    /// Voice, seconds alone and fingerprint.
    prints: Vec<(usize, f32, Vec<f32>)>,
}

/// Hears a recording piece by piece, so that long ones need little memory.
pub struct Listener<'a> {
    models: &'a Models,
    threads: usize,
    /// The sound from the next window on.
    sound: Vec<f32>,
    heard: Vec<Heard>,
    samples: usize,
}

impl<'a> Listener<'a> {
    pub fn new(models: &'a Models, threads: usize) -> Self {
        Self {
            models,
            threads: threads.max(1),
            sound: Vec::new(),
            heard: Vec::new(),
            samples: 0,
        }
    }

    /// Takes the next part of the recording: 16 kHz, one channel.
    pub fn hear(&mut self, sound: &[f32]) -> Result<(), Error> {
        self.samples += sound.len();
        self.sound.extend(sound);
        while self.sound.len() >= WINDOW + (self.threads - 1) * STEP {
            self.listen(self.threads)?;
        }
        Ok(())
    }

    /// How much of the recording has been listened to.
    pub fn position_ms(&self) -> u64 {
        (self.heard.len() * STEP * 1000 / RATE) as u64
    }

    /// Listens to this many windows at the same time.
    fn listen(&mut self, windows: usize) -> Result<(), Error> {
        let (models, sound) = (self.models, &self.sound);
        let heard: Vec<_> = std::thread::scope(|scope| {
            let tasks: Vec<_> = (0..windows)
                .map(|i| {
                    let from = (i * STEP).min(sound.len());
                    let part = &sound[from..sound.len().min(from + WINDOW)];
                    scope.spawn(|| models.listen(part))
                })
                .collect();
            tasks
                .into_iter()
                .map(|task| task.join().unwrap_or(Err(Error::Model("it failed"))))
                .collect()
        });
        for heard in heard {
            self.heard.push(heard?);
        }
        self.sound.drain(..(windows * STEP).min(self.sound.len()));
        Ok(())
    }

    /// The recording is complete. `people` is how many there are, if known.
    pub fn finish(mut self, people: Option<usize>) -> Result<Vec<Turn>, Error> {
        // The last window must reach the end.
        while self.heard.is_empty() || self.sound.len() > WINDOW - STEP {
            let open = self.sound.len().saturating_sub(WINDOW - STEP);
            self.listen(open.div_ceil(STEP).clamp(1, self.threads))?;
        }
        let mut voices = Vec::new();
        let mut places = Vec::new();
        for (window, heard) in self.heard.iter_mut().enumerate() {
            for (voice, seconds, print) in std::mem::take(&mut heard.prints) {
                places.push((window, voice));
                voices.push(Voice {
                    window,
                    seconds,
                    print,
                });
            }
        }
        let persons = group(&voices, people);
        let mut who = vec![[None; VOICES]; self.heard.len()];
        for (&(window, voice), &person) in places.iter().zip(&persons) {
            who[window][voice] = Some(person);
        }
        let speaking: Vec<&[u8]> = self.heard.iter().map(|h| &h.speaking[..]).collect();
        Ok(turns(&speaking, &who, self.samples))
    }
}

/// The windows overlap. At each moment they vote on how many people speak and
/// who they are.
fn turns(speaking: &[&[u8]], who: &[[Option<usize>; VOICES]], samples: usize) -> Vec<Turn> {
    let count = who.iter().flatten().flatten().max().map_or(0, |m| m + 1);
    let frames = samples.div_ceil(RATE * FRAME_MS / 1000);
    let (per_window, per_step) = (frames_of(WINDOW), frames_of(STEP));
    let mut votes = vec![0_u32; count];
    let mut open: Vec<Option<usize>> = vec![None; count];
    let mut turns = Vec::new();
    for frame in 0..=frames {
        votes.fill(0);
        let (mut windows, mut voices) = (0, 0);
        if frame < frames {
            let first = (frame + 1).saturating_sub(per_window).div_ceil(per_step);
            let end = (frame / per_step + 1).min(speaking.len());
            for window in first..end {
                let at = (frame - window * per_step) * speaking[window].len() / per_window;
                let bits = speaking[window][at];
                windows += 1;
                voices += bits.count_ones();
                for voice in (0..VOICES).filter(|v| bits & (1 << v) != 0) {
                    if let Some(person) = who[window][voice] {
                        votes[person] += 1;
                    }
                }
            }
        }
        // Rounded, and never more than two at once.
        let speak = ((2 * voices + windows) / (2 * windows).max(1)).min(2);
        let mut now = [None; 2];
        for slot in 0..speak as usize {
            let others = (0..count).filter(|p| votes[*p] > 0 && !now.contains(&Some(*p)));
            now[slot] = others.max_by_key(|&p| (votes[p], std::cmp::Reverse(p)));
        }
        for (person, open) in open.iter_mut().enumerate() {
            match (*open, now.contains(&Some(person))) {
                (None, true) => *open = Some(frame),
                (Some(start), false) => {
                    turns.push(Turn {
                        start_ms: (start * FRAME_MS) as u64,
                        end_ms: (frame * FRAME_MS) as u64,
                        speaker: person,
                    });
                    *open = None;
                }
                _ => {}
            }
        }
    }
    turns.sort_by_key(|t| (t.start_ms, t.end_ms));
    let mut order = Vec::new();
    for turn in &mut turns {
        let known = order.iter().position(|&p| p == turn.speaker);
        turn.speaker = known.unwrap_or_else(|| {
            order.push(turn.speaker);
            order.len() - 1
        });
    }
    turns
}

fn frames_of(samples: usize) -> usize {
    samples * 1000 / RATE / FRAME_MS
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_vote_and_people_are_numbered_by_first_speech() {
        // Two windows, 12.5 s. Person 1 speaks first, then person 0.
        let first: Vec<u8> = (0..100)
            .map(|i| if i < 50 { 0b001 } else { 0b010 })
            .collect();
        let second: Vec<u8> = (0..100)
            .map(|i| if i < 25 { 0b100 } else { 0b001 })
            .collect();
        let who = [[Some(1), Some(0), None], [Some(0), None, Some(1)]];
        let turns = turns(&[&first, &second], &who, RATE * 25 / 2);
        let turn = |start_ms, end_ms, speaker| Turn {
            start_ms,
            end_ms,
            speaker,
        };
        assert_eq!(turns, [turn(0, 5000, 0), turn(5000, 12_500, 1)]);
    }

    #[test]
    fn no_windows_or_voices_give_no_turns() {
        assert!(turns(&[], &[], 0).is_empty());
        assert!(turns(&[&[0; 10]], &[[None; VOICES]], WINDOW).is_empty());
    }

    #[test]
    fn other_files_are_not_accepted_as_models() {
        assert!(Models::load(b"hello", b"hello").is_err());
    }
}
