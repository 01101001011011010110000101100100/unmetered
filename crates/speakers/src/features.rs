//! Describes sound the way the voice model was trained: the energy in 80
//! frequency bands, 100 times a second (Kaldi "fbank" features).

use crate::RATE;
use std::f32::consts::PI;

pub const BANDS: usize = 80;
const FRAME: usize = 400;
const SHIFT: usize = 160;
const SIZE: usize = 512;

pub struct Features {
    window: Vec<f32>,
    /// For each band, its first frequency and the weights from there on.
    bands: Vec<(usize, Vec<f32>)>,
    /// Factors of the Fourier transform.
    turns: Vec<(f32, f32)>,
}

impl Features {
    pub fn new() -> Self {
        let mel = |hz: f32| 1127.0 * (1.0 + hz / 700.0).ln();
        let (low, high) = (mel(20.0), mel(RATE as f32 / 2.0));
        let width = (high - low) / (BANDS + 1) as f32;
        let bands = (0..BANDS).map(|band| {
            let left = low + band as f32 * width;
            let weights = (0..SIZE / 2).map(|i| {
                let at = (mel(i as f32 * RATE as f32 / SIZE as f32) - left) / width;
                at.min(2.0 - at).max(0.0)
            });
            let weights: Vec<f32> = weights.collect();
            let used = |w: &f32| *w > 0.0;
            let first = weights.iter().position(used).unwrap_or(0);
            let end = weights.iter().rposition(used).map_or(first, |i| i + 1);
            (first, weights[first..end].to_vec())
        });
        Self {
            window: (0..FRAME)
                .map(|i| 0.54 - 0.46 * (2.0 * PI * i as f32 / (FRAME - 1) as f32).cos())
                .collect(),
            bands: bands.collect(),
            turns: (0..SIZE / 2)
                .map(|i| (-2.0 * PI * i as f32 / SIZE as f32).sin_cos())
                .map(|(sin, cos)| (cos, sin))
                .collect(),
        }
    }

    /// One row of bands for each frame, without the recording's own average.
    /// Empty if the sound is shorter than one frame.
    pub fn of(&self, sound: &[f32]) -> Vec<f32> {
        let mut out = Vec::with_capacity(sound.len() / SHIFT * BANDS);
        let mut re = [0.0; SIZE];
        let mut im = [0.0; SIZE];
        for frame in sound.windows(FRAME).step_by(SHIFT) {
            let mean = frame.iter().sum::<f32>() / FRAME as f32;
            let at = |i: usize| (frame[i] - mean) * 32768.0;
            re.fill(0.0);
            im.fill(0.0);
            for i in 0..FRAME {
                let before = at(i.saturating_sub(1));
                re[i] = (at(i) - 0.97 * before) * self.window[i];
            }
            self.transform(&mut re, &mut im);
            for (first, weights) in &self.bands {
                let energy: f32 = weights
                    .iter()
                    .zip(re[*first..].iter().zip(&im[*first..]))
                    .map(|(w, (re, im))| w * (re * re + im * im))
                    .sum();
                out.push(energy.max(f32::EPSILON).ln());
            }
        }
        let frames = (out.len() / BANDS).max(1) as f32;
        for band in 0..BANDS {
            let mean = out.iter().skip(band).step_by(BANDS).sum::<f32>() / frames;
            out.iter_mut()
                .skip(band)
                .step_by(BANDS)
                .for_each(|v| *v -= mean);
        }
        out
    }

    /// Fourier transform in place.
    fn transform(&self, re: &mut [f32; SIZE], im: &mut [f32; SIZE]) {
        for i in 0..SIZE {
            let j = i.reverse_bits() >> (usize::BITS - SIZE.ilog2());
            if i < j {
                re.swap(i, j);
                im.swap(i, j);
            }
        }
        let mut half = 1;
        while half < SIZE {
            let step = SIZE / 2 / half;
            for start in (0..SIZE).step_by(2 * half) {
                for k in 0..half {
                    let (cos, sin) = self.turns[k * step];
                    let (a, b) = (start + k, start + k + half);
                    let (x, y) = (re[b] * cos - im[b] * sin, re[b] * sin + im[b] * cos);
                    (re[b], im[b]) = (re[a] - x, im[a] - y);
                    (re[a], im[a]) = (re[a] + x, im[a] + y);
                }
            }
            half *= 2;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tone_is_loudest_in_its_own_band() {
        let features = Features::new();
        // Silence first, so that the tone differs from the average.
        let sound: Vec<f32> = (0..RATE)
            .map(|i| {
                let on = i > RATE / 2;
                if on {
                    (2.0 * PI * 1000.0 * i as f32 / RATE as f32).sin() * 0.3
                } else {
                    0.0
                }
            })
            .collect();
        let rows = features.of(&sound);
        assert_eq!(rows.len(), 98 * BANDS);
        let last = &rows[97 * BANDS..];
        let loudest = (0..BANDS).max_by(|&a, &b| last[a].total_cmp(&last[b]));
        // 1000 Hz lies about a third of the way up the mel scale.
        assert!(matches!(loudest, Some(26..=29)), "{loudest:?}");
        assert!(features.of(&sound[..FRAME - 1]).is_empty());
    }
}
