//! Converts sound of any rate to 16 kHz.

use crate::audio::SAMPLE_RATE;
use std::f64::consts::PI;

/// Zero crossings of the filter on each side. More gives a sharper cut.
const CROSSINGS: f64 = 16.0;
/// Keeps the cut below the highest pitch that 16 kHz can hold.
const CUT: f64 = 0.94;

/// A low-pass filter, worked out beforehand for every position that an output
/// sample can have between two input samples.
pub struct Resampler {
    filters: Vec<f32>,
    /// Length of one filter.
    taps: usize,
    /// Input samples per output sample, as the fraction `step / phases`.
    step: usize,
    phases: usize,
    phase: usize,
    /// Input that is still needed.
    input: Vec<f32>,
}

impl Resampler {
    /// `None` for rates that no real file has.
    pub fn new(rate: u32) -> Option<Self> {
        if !(4_000..=192_000).contains(&rate) {
            return None;
        }
        let (rate, target) = (rate as usize, SAMPLE_RATE as usize);
        let divisor = gcd(rate, target);
        let (step, phases) = (rate / divisor, target / divisor);
        let cut = (target as f64 / rate as f64).min(1.0) * CUT;
        let half = (CROSSINGS / cut).ceil() as usize;
        let mut filters = Vec::with_capacity(phases * half * 2);
        for phase in 0..phases {
            let offset = phase as f64 / phases as f64;
            let filter: Vec<f64> = (0..half * 2)
                .map(|tap| {
                    let x = tap as f64 - (half - 1) as f64 - offset;
                    let window = (PI * x / (2.0 * half as f64)).cos().powi(2);
                    sinc(x * cut) * window
                })
                .collect();
            let sum: f64 = filter.iter().sum();
            filters.extend(filter.iter().map(|f| (f / sum) as f32));
        }
        Some(Self {
            filters,
            taps: half * 2,
            step,
            phases,
            phase: 0,
            // So that the first output falls on the first input.
            input: vec![0.0; half - 1],
        })
    }

    pub fn push(&mut self, samples: &[f32], out: &mut Vec<f32>) {
        self.input.extend(samples);
        let mut from = 0;
        while let Some(input) = self.input.get(from..from + self.taps) {
            let filter = &self.filters[self.phase * self.taps..][..self.taps];
            let sum: f32 = input.iter().zip(filter).map(|(a, b)| a * b).sum();
            out.push(if sum.is_finite() { sum } else { 0.0 });
            self.phase += self.step;
            from += self.phase / self.phases;
            self.phase %= self.phases;
        }
        // A step is always shorter than the filter, so `from` is in the input.
        self.input.drain(..from);
    }

    /// Brings out the last samples.
    pub fn finish(&mut self, out: &mut Vec<f32>) {
        self.push(&vec![0.0; self.taps / 2], out);
    }
}

fn sinc(x: f64) -> f64 {
    if x == 0.0 {
        1.0
    } else {
        (PI * x).sin() / (PI * x)
    }
}

fn gcd(a: usize, b: usize) -> usize {
    if b == 0 { a } else { gcd(b, a % b) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(rate: u32, pitch: f64) -> Vec<f32> {
        let sample = |i: u32| (2.0 * PI * pitch * f64::from(i) / f64::from(rate)).sin() as f32;
        (0..rate).map(sample).collect()
    }

    /// In blocks of uneven length, as files deliver it.
    fn convert(rate: u32, input: &[f32]) -> Vec<f32> {
        let mut resampler = Resampler::new(rate).unwrap();
        let mut out = Vec::new();
        for (i, block) in input.chunks(997).enumerate() {
            let (a, b) = block.split_at(block.len() * (i % 4) / 4);
            resampler.push(a, &mut out);
            resampler.push(b, &mut out);
        }
        resampler.finish(&mut out);
        out
    }

    #[test]
    fn speech_stays_and_higher_pitches_go() {
        for rate in [8_000, 16_000, 22_050, 44_100, 48_000, 96_000] {
            let out = convert(rate, &tone(rate, 1000.0));
            assert!(out.len().abs_diff(16_000) <= 1, "{rate}: {}", out.len());
            let wanted = tone(16_000, 1000.0);
            let off = (100..15_900).map(|i| (out[i] - wanted[i]).abs());
            assert!(off.fold(0.0, f32::max) < 0.01, "{rate}");
        }
        // Would otherwise come back as a tone of 4000 Hz.
        let out = convert(48_000, &tone(48_000, 12_000.0));
        assert!(out[100..15_900].iter().all(|s| s.abs() < 0.01));
    }

    #[test]
    fn impossible_rates_are_refused() {
        assert!(Resampler::new(0).is_none() && Resampler::new(u32::MAX).is_none());
    }
}
