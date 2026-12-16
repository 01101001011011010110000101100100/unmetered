//! Transcribes a recording while it is still being made. Finished parts are cut
//! off at pauses, so that little is left to do when the user stops speaking.
//! The rest can be previewed, to show the user words while they speak.

use crate::{audio::SAMPLE_RATE, speech::Engine};
use std::{
    fs::File,
    io::{self, Read, Seek, SeekFrom},
    path::Path,
    sync::atomic::{AtomicBool, Ordering::Relaxed},
    thread::sleep,
    time::{Duration, Instant},
};
use unmetered_transcribe_protocol::Failure;

const LOOK_EVERY: Duration = Duration::from_millis(50);
/// The app's recorder writes exactly this before the sound.
const WAV_HEADER_BYTES: u64 = 44;
const SECOND: usize = SAMPLE_RATE as usize;
const FRAME: usize = SECOND / 20;
/// Shorter gaps occur inside sentences.
const PAUSE_FRAMES: usize = 12;
/// Less sound than this after the last cut is a click or a breath, from which
/// Whisper would invent words.
const SPEECH_FRAMES: usize = 3;
/// Less context than this costs accuracy.
const SHORTEST: usize = 8 * SECOND;
/// Whisper works on 30 seconds at a time, so parts of about that length cost
/// nothing extra, however slow the PC is.
const LONGEST_WAIT: usize = 25 * SECOND;

const PREVIEW_EVERY: Duration = Duration::from_millis(600);
/// A preview of more sound would take twice as long.
const PREVIEW_LONGEST: usize = 29 * SECOND;
/// The user may have to wait for a preview that has just begun, so a PC that
/// needs longer than this shows none.
const PREVIEW_SLOWEST: Duration = Duration::from_millis(700);

/// `ended` becomes true once the file is complete.
pub fn run(
    path: &Path,
    speech: &mut Engine,
    ended: &AtomicBool,
    preview: bool,
) -> Result<(), Failure> {
    let mut file = open(path).map_err(|_| Failure::Unreadable)?;
    let mut sound = Sound::default();
    let mut shortest = if speech.gpu().is_some() {
        SHORTEST
    } else {
        LONGEST_WAIT
    };
    let mut previews = (preview && speech.gpu().is_some()).then(Previews::default);
    loop {
        // Before reading, so that the last sound is never missed.
        let last = ended.load(Relaxed);
        sound
            .read_from(&mut file)
            .map_err(|_| Failure::Unreadable)?;
        if last {
            if sound.has_speech() {
                speech.transcribe(&sound.samples, sound.start_ms())?;
            }
            return Ok(());
        }
        if let Some(end) = sound.cut(shortest) {
            let began = Instant::now();
            speech.transcribe(&sound.samples[..end], sound.start_ms())?;
            sound.remove(end);
            // Busy for a quarter of the time at most, so the user rarely has to
            // wait for a part that has just begun.
            let cost = began.elapsed().as_millis() as usize * SECOND / 1000;
            shortest = (cost * 4).clamp(SHORTEST, LONGEST_WAIT);
        } else if previews.as_mut().is_some_and(|p| p.due(&sound)) {
            let began = Instant::now();
            speech.preview(&sound.samples)?;
            previews = previews.and_then(|p| p.after(&sound, began.elapsed()));
        } else {
            sleep(LOOK_EVERY);
        }
    }
}

fn open(path: &Path) -> io::Result<File> {
    let mut file = File::open(path)?;
    file.seek(SeekFrom::Start(WAV_HEADER_BYTES))?;
    Ok(file)
}

/// Decides when the next preview is worth its time.
#[derive(Default)]
struct Previews {
    next: Option<Instant>,
    /// End of the sound in the last preview, as a position in the recording.
    seen: u64,
}

impl Previews {
    fn due(&self, sound: &Sound) -> bool {
        let from = self.seen.saturating_sub(sound.start) as usize;
        self.next.is_none_or(|next| Instant::now() >= next)
            && sound.samples.len() <= PREVIEW_LONGEST
            && sound.speaks_after(from)
    }

    /// `None` ends the previews, because they take too long.
    fn after(self, sound: &Sound, cost: Duration) -> Option<Self> {
        // The graphics card needs longer the first time.
        let first = self.next.is_none();
        (first || cost <= PREVIEW_SLOWEST).then(|| Self {
            next: Some(Instant::now() + PREVIEW_EVERY.max(cost * 2)),
            seen: sound.start + sound.samples.len() as u64,
        })
    }
}

/// What has not been transcribed yet.
#[derive(Default)]
struct Sound {
    samples: Vec<f32>,
    /// Half a sample, when the file was read in the middle of a write.
    odd: Option<u8>,
    /// Position of the first sample in the recording.
    start: u64,
    /// Tells speech from background noise. Known after the first cut.
    threshold: Option<f32>,
}

impl Sound {
    fn read_from(&mut self, file: &mut impl Read) -> io::Result<()> {
        let mut bytes: Vec<u8> = self.odd.take().into_iter().collect();
        file.read_to_end(&mut bytes)?;
        let (pairs, odd) = bytes.as_chunks();
        self.odd = odd.first().copied();
        let samples = pairs.iter().map(|b| f32::from(i16::from_le_bytes(*b)));
        self.samples.extend(samples.map(|s| s / 32768.0));
        Ok(())
    }

    fn start_ms(&self) -> u64 {
        self.start * 1000 / SAMPLE_RATE
    }

    /// The middle of the longest pause after `shortest` samples.
    fn cut(&mut self, shortest: usize) -> Option<usize> {
        if self.samples.len() < shortest {
            return None;
        }
        let frames = loudness(&self.samples);
        let threshold = threshold(&frames)?;
        let mut best: Option<(usize, usize)> = None;
        let mut from = 0;
        for at in 0..=frames.len() {
            if frames.get(at).is_some_and(|f| *f < threshold) {
                continue;
            }
            let (length, middle) = (at - from, (from + at) / 2 * FRAME);
            if length >= PAUSE_FRAMES
                && middle >= shortest
                && best.is_none_or(|(longest, _)| length > longest)
            {
                best = Some((length, middle));
            }
            from = at + 1;
        }
        let (_, middle) = best?;
        self.threshold = Some(threshold);
        Some(middle)
    }

    /// Whether a voice was clearly heard after the first `from` samples. Unlike
    /// `has_speech` it is false when in doubt.
    fn speaks_after(&self, from: usize) -> bool {
        let frames = loudness(&self.samples);
        let Some(threshold) = threshold(&frames).or(self.threshold) else {
            return false;
        };
        let new = frames.iter().skip(from / FRAME);
        new.filter(|f| **f >= threshold).count() >= SPEECH_FRAMES
    }

    fn remove(&mut self, end: usize) {
        self.samples.drain(..end);
        self.start += end as u64;
    }

    /// Always true before the first cut: then nothing is known about the
    /// background, and everything goes to Whisper as one piece.
    fn has_speech(&self) -> bool {
        let Some(threshold) = self.threshold else {
            return !self.samples.is_empty();
        };
        let frames = loudness(&self.samples);
        frames.iter().filter(|f| **f >= threshold).count() >= SPEECH_FRAMES
    }
}

fn loudness(samples: &[f32]) -> Vec<f32> {
    let loudness = |frame: &[f32]| {
        let energy: f32 = frame.iter().map(|s| s * s).sum();
        (energy / frame.len() as f32).sqrt()
    };
    samples.chunks(FRAME).map(loudness).collect()
}

/// Between the background and the voice, or `None` when they are too close to
/// tell apart, as with loud music or while nobody speaks.
fn threshold(frames: &[f32]) -> Option<f32> {
    let mut sorted = frames.to_vec();
    sorted.sort_by(f32::total_cmp);
    let background = sorted.get(sorted.len() / 10)?.max(0.0001);
    let voice = *sorted.get(sorted.len() * 9 / 10)?;
    (voice > background * 4.0).then(|| (background * voice).sqrt())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Parts of (seconds, loudness).
    fn sound(parts: &[(f32, f32)]) -> Sound {
        let samples = parts.iter().flat_map(|(seconds, loudness)| {
            let count = (seconds * SECOND as f32) as usize;
            (0..count).map(move |i| if i % 2 == 0 { *loudness } else { -loudness })
        });
        Sound {
            samples: samples.collect(),
            ..Default::default()
        }
    }
    const VOICE: f32 = 0.1;
    const NOISE: f32 = 0.002;

    #[test]
    fn cuts_in_the_longest_pause() {
        let mut s = sound(&[
            (5.0, VOICE),
            (2.0, NOISE), // too early
            (3.0, VOICE),
            (1.0, NOISE), // from 10 s to 11 s
            (3.0, VOICE),
            (0.7, NOISE),
            (2.0, VOICE),
        ]);
        let cut = s.cut(SHORTEST).unwrap();
        assert!(cut.abs_diff(10 * SECOND + SECOND / 2) <= FRAME);
        s.remove(cut);
        assert!(s.start_ms().abs_diff(10_500) <= 50);
        assert!(s.has_speech());
    }

    #[test]
    fn never_cuts_without_a_clear_pause() {
        for parts in [
            vec![(7.0, VOICE), (0.9, NOISE)],               // too short
            vec![(9.0, VOICE), (0.3, NOISE), (9.0, VOICE)], // inside a sentence
            vec![(20.0, NOISE)],                            // nobody speaks
            vec![(9.0, VOICE), (1.0, 0.05), (9.0, VOICE)],  // loud background
            vec![],
        ] {
            assert_eq!(sound(&parts).cut(SHORTEST), None, "{parts:?}");
        }
    }

    #[test]
    fn a_click_after_the_last_cut_is_not_speech() {
        for (length, expected) in [(0.1, false), (0.3, true)] {
            let mut s = sound(&[(9.0, VOICE), (2.0, NOISE), (length, VOICE), (1.0, NOISE)]);
            let cut = s.cut(SHORTEST).unwrap();
            s.remove(cut);
            assert_eq!(s.has_speech(), expected, "{length}");
        }
        assert!(sound(&[(0.1, VOICE)]).has_speech());
        assert!(!sound(&[]).has_speech());
    }

    #[test]
    fn previews_wait_for_new_speech_and_stop_when_slow() {
        let fast = Duration::from_millis(100);
        let mut s = sound(&[(2.0, NOISE)]);
        assert!(!Previews::default().due(&s));
        s.samples.extend(sound(&[(1.0, VOICE)]).samples);
        assert!(Previews::default().due(&s));

        let mut previews = Previews::default().after(&s, fast).unwrap();
        assert!(!previews.due(&s)); // too soon
        previews.next = Some(Instant::now());
        assert!(!previews.due(&s)); // nothing new
        s.samples.extend(sound(&[(1.0, VOICE)]).samples);
        assert!(previews.due(&s));
        s.threshold = Some(0.01); // as after a cut
        s.remove(2 * SECOND); // the place in the recording stays right
        assert!(previews.due(&s));
        s.samples.truncate(SECOND);
        assert!(!previews.due(&s));

        let slow = PREVIEW_SLOWEST * 2;
        let first = Previews::default().after(&s, slow).unwrap();
        assert!(first.after(&s, slow).is_none());
        assert!(!Previews::default().due(&sound(&[(10.0, NOISE), (20.0, VOICE)])));
    }

    #[test]
    fn samples_split_between_two_reads_stay_whole() {
        let mut s = Sound::default();
        for part in [&[0u8, 64, 0][..], &[192, 1], &[0]] {
            s.read_from(&mut &part[..]).unwrap();
        }
        assert_eq!(s.samples, [0.5, -0.5, 1.0 / 32768.0]);
    }
}
