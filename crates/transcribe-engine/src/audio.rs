//! Splits long audio into chunks, so that memory use does not depend on the
//! length of the file. Cuts are made in the quietest spot to keep words whole.

pub const SAMPLE_RATE: u64 = 16_000;
const SECOND: usize = SAMPLE_RATE as usize;
const CHUNK: usize = 600 * SECOND;
/// How far back from the end of a full chunk a cut may be.
const SEARCH: usize = 20 * SECOND;
const WINDOW: usize = SECOND / 5;

#[derive(Default)]
pub struct Chunker {
    buffer: Vec<f32>,
    /// Samples at the front of `buffer` that were already handed out.
    used: usize,
    /// Position of the front of `buffer` in the file.
    start: u64,
    ended: bool,
}

pub struct Chunk<'a> {
    pub samples: &'a [f32],
    /// Position in the file, in samples.
    pub start: u64,
}

impl Chunker {
    /// `read` appends samples and returns false at the end of the file.
    pub fn next<E>(
        &mut self,
        mut read: impl FnMut(&mut Vec<f32>) -> Result<bool, E>,
    ) -> Result<Option<Chunk<'_>>, E> {
        self.buffer.drain(..self.used);
        self.start += self.used as u64;
        self.used = 0;
        while !self.ended && self.buffer.len() < CHUNK {
            self.ended = !read(&mut self.buffer)?;
        }
        if self.buffer.is_empty() {
            return Ok(None);
        }
        self.used = if self.buffer.len() > CHUNK || !self.ended {
            quietest(&self.buffer[..CHUNK.min(self.buffer.len())])
        } else {
            self.buffer.len()
        };
        Ok(Some(Chunk {
            samples: &self.buffer[..self.used],
            start: self.start,
        }))
    }
}

/// The middle of the quietest moment near the end of `samples`.
fn quietest(samples: &[f32]) -> usize {
    let from = samples.len().saturating_sub(SEARCH);
    let energy = |at: usize| -> f32 { samples[at..at + WINDOW].iter().map(|s| s * s).sum() };
    (from..samples.len().saturating_sub(WINDOW))
        .step_by(WINDOW / 2)
        .min_by(|a, b| energy(*a).total_cmp(&energy(*b)))
        .map_or(samples.len(), |at| at + WINDOW / 2)
}

/// Appends interleaved little-endian 32-bit float audio as mono.
pub fn append_mono(bytes: &[u8], channels: usize, out: &mut Vec<f32>) {
    out.extend(bytes.chunks_exact(4 * channels).map(|frame| {
        let sum: f32 = frame
            .as_chunks()
            .0
            .iter()
            .map(|sample| f32::from_le_bytes(*sample))
            .sum();
        let mean = sum / channels as f32;
        if mean.is_finite() { mean } else { 0.0 }
    }));
}

/// Digital silence, on which speech models tend to invent words.
pub fn is_silent(samples: &[f32]) -> bool {
    samples.iter().all(|s| s.abs() < 0.0003)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Feeds `total` samples in blocks and returns the chunks' bounds.
    fn split(total: usize, quiet_at: usize) -> Vec<(u64, usize)> {
        let mut sent = 0;
        let mut chunker = Chunker::default();
        let mut bounds = Vec::new();
        while let Some(chunk) = chunker
            .next(|out| {
                let block = (total - sent).min(7 * SECOND);
                out.extend((sent..sent + block).map(|i| {
                    if i.abs_diff(quiet_at) < SECOND {
                        0.0
                    } else {
                        0.5
                    }
                }));
                sent += block;
                Ok::<_, ()>(sent < total)
            })
            .unwrap()
        {
            bounds.push((chunk.start, chunk.samples.len()));
        }
        bounds
    }

    #[test]
    fn short_audio_stays_whole() {
        assert_eq!(split(30 * SECOND, 0), [(0, 30 * SECOND)]);
        assert_eq!(split(CHUNK, 0), [(0, CHUNK)]);
        assert!(split(0, 0).is_empty());
    }

    #[test]
    fn long_audio_is_cut_in_the_quiet_spot_without_losing_samples() {
        let total = 2 * CHUNK + 5 * SECOND;
        let bounds = split(total, CHUNK - 10 * SECOND);
        assert!(bounds[0].1.abs_diff(CHUNK - 10 * SECOND) <= SECOND);
        let mut expected = 0;
        for (start, len) in &bounds {
            assert_eq!(*start, expected);
            assert!(*len > 0 && *len <= CHUNK);
            expected += *len as u64;
        }
        assert_eq!(expected, total as u64);
    }

    #[test]
    fn channels_are_averaged_and_bad_values_silenced() {
        let bytes: Vec<u8> = [1.0f32, 0.0, f32::NAN, 1.0, -0.5, -0.5]
            .iter()
            .flat_map(|s| s.to_le_bytes())
            .collect();
        let mut out = Vec::new();
        append_mono(&bytes, 2, &mut out);
        assert_eq!(out, [0.5, 0.0, -0.5]);
        assert!(!is_silent(&out));
        assert!(is_silent(&[0.0, 0.0001]));
    }
}
