//! Converts a finished sound to MP3 with the encoder of Windows. It takes 48 kHz
//! but not the 24 kHz of the voices, so the sound is doubled first.

use std::{
    fs::File,
    io::{self, BufReader, Read, Seek, SeekFrom},
    path::Path,
};
use unmetered_speak_protocol::SAMPLE_RATE;
use windows::{
    Win32::{
        Media::MediaFoundation::{
            IMFMediaType, IMFSinkWriter, MF_MT_AUDIO_AVG_BYTES_PER_SECOND,
            MF_MT_AUDIO_BITS_PER_SAMPLE, MF_MT_AUDIO_BLOCK_ALIGNMENT, MF_MT_AUDIO_NUM_CHANNELS,
            MF_MT_AUDIO_SAMPLES_PER_SECOND, MF_MT_MAJOR_TYPE, MF_MT_SUBTYPE,
            MF_TRANSCODE_CONTAINERTYPE, MF_VERSION, MFAudioFormat_MP3, MFAudioFormat_PCM,
            MFCreateAttributes, MFCreateMediaType, MFCreateMemoryBuffer, MFCreateSample,
            MFCreateSinkWriterFromURL, MFMediaType_Audio, MFSTARTUP_LITE, MFShutdown, MFStartup,
            MFTranscodeContainerType_MP3,
        },
        System::Com::{COINIT_MULTITHREADED, CoInitializeEx, CoUninitialize},
    },
    core::HSTRING,
};

const HEADER_BYTES: u64 = 44;
const RATE: u32 = SAMPLE_RATE * 2;
/// 128 kbit/s, plenty for one voice.
const MP3_BYTES_PER_SECOND: u32 = 16_000;
/// A quarter of a second.
const BLOCK_SAMPLES: usize = SAMPLE_RATE as usize / 4;

/// `wav` is one that the engine wrote. `mp3` is replaced if it exists.
pub fn convert(wav: &Path, mp3: &Path) -> io::Result<()> {
    let mut sound = BufReader::new(File::open(wav)?);
    sound.seek(SeekFrom::Start(HEADER_BYTES))?;
    // On its own thread, as the caller may have set up COM differently.
    std::thread::scope(|scope| {
        let encoder = scope.spawn(|| encode(&mut sound, mp3));
        let failed = |_| Err(io::Error::other("the encoder panicked"));
        encoder.join().unwrap_or_else(failed)
    })
}

fn encode(sound: &mut impl Read, mp3: &Path) -> io::Result<()> {
    // SAFETY: each start is matched by its end, after everything made in
    // between was released.
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
        let started = MFStartup(MF_VERSION, MFSTARTUP_LITE);
        let result = started.map_err(io::Error::from).and_then(|()| {
            let written = write(sound, mp3);
            let _ = MFShutdown();
            written
        });
        CoUninitialize();
        result
    }
}

/// # Safety
/// Media Foundation must have been started.
unsafe fn write(sound: &mut impl Read, mp3: &Path) -> io::Result<()> {
    // SAFETY: plain calls with valid arguments.
    unsafe {
        let mut settings = None;
        MFCreateAttributes(&raw mut settings, 1)?;
        let settings = settings.ok_or_else(|| io::Error::other("no settings"))?;
        // Otherwise Windows looks at the end of the file's name.
        settings.SetGUID(&MF_TRANSCODE_CONTAINERTYPE, &MFTranscodeContainerType_MP3)?;
        let writer = MFCreateSinkWriterFromURL(&HSTRING::from(mp3), None, &settings)?;
        let output = media_type()?;
        output.SetGUID(&MF_MT_SUBTYPE, &MFAudioFormat_MP3)?;
        output.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, MP3_BYTES_PER_SECOND)?;
        let stream = writer.AddStream(&output)?;
        let input = media_type()?;
        input.SetGUID(&MF_MT_SUBTYPE, &MFAudioFormat_PCM)?;
        input.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, 16)?;
        input.SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, 2)?;
        input.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, RATE * 2)?;
        writer.SetInputMediaType(stream, &input, None)?;
        writer.BeginWriting()?;

        let mut doubler = Doubler::default();
        let mut done = 0;
        let mut bytes = Vec::new();
        loop {
            bytes.clear();
            let block = BLOCK_SAMPLES as u64 * 2;
            let last = (sound.by_ref().take(block).read_to_end(&mut bytes)? as u64) < block;
            let samples = bytes.as_chunks().0.iter().map(|b| i16::from_le_bytes(*b));
            add(&writer, stream, &doubler.add(samples, last), &mut done)?;
            if last {
                return Ok(writer.Finalize()?);
            }
        }
    }
}

/// # Safety
/// Media Foundation must have been started.
unsafe fn media_type() -> windows::core::Result<IMFMediaType> {
    // SAFETY: plain calls with valid arguments.
    unsafe {
        let kind = MFCreateMediaType()?;
        kind.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
        kind.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, RATE)?;
        kind.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, 1)?;
        Ok(kind)
    }
}

/// `done` counts the samples written so far.
///
/// # Safety
/// Media Foundation must have been started.
unsafe fn add(
    writer: &IMFSinkWriter,
    stream: u32,
    samples: &[i16],
    done: &mut i64,
) -> windows::core::Result<()> {
    if samples.is_empty() {
        return Ok(());
    }
    let length = samples.len() * 2;
    let time = |samples: i64| samples * 10_000_000 / i64::from(RATE);
    let end = *done + samples.len() as i64;
    // SAFETY: the buffer has room for `length` bytes while it is locked.
    unsafe {
        let buffer = MFCreateMemoryBuffer(length as u32)?;
        let mut to = std::ptr::null_mut();
        buffer.Lock(&raw mut to, None, None)?;
        std::ptr::copy_nonoverlapping(samples.as_ptr().cast(), to, length);
        buffer.Unlock()?;
        buffer.SetCurrentLength(length as u32)?;
        let sample = MFCreateSample()?;
        sample.AddBuffer(&buffer)?;
        sample.SetSampleTime(time(*done))?;
        sample.SetSampleDuration(time(end) - time(*done))?;
        writer.WriteSample(stream, &sample)?;
    }
    *done = end;
    Ok(())
}

/// Doubles the sample rate. Each new sample is a windowed sinc over the 16
/// known ones around it.
struct Doubler {
    weights: [f32; SIDE * 2],
    /// Starts with silence, so the first real samples have neighbours.
    recent: Vec<f32>,
}

const SIDE: usize = 8;

impl Default for Doubler {
    fn default() -> Self {
        use std::f32::consts::PI;
        let mut weights: [f32; SIDE * 2] = std::array::from_fn(|i| {
            let x = i as f32 - SIDE as f32 + 0.5;
            let window = (x * PI / (SIDE as f32 * 2.0)).cos().powi(2);
            (x * PI).sin() / (x * PI) * window
        });
        let sum: f32 = weights.iter().sum();
        weights.iter_mut().for_each(|w| *w /= sum);
        Self {
            weights,
            recent: vec![0.0; SIDE - 1],
        }
    }
}

impl Doubler {
    /// The result lags behind a little until `last`.
    fn add(&mut self, samples: impl Iterator<Item = i16>, last: bool) -> Vec<i16> {
        self.recent.extend(samples.map(f32::from));
        if last {
            self.recent.extend([0.0; SIDE]);
        }
        let windows = self.recent.windows(SIDE * 2);
        let used = windows.len();
        let mut out = Vec::with_capacity(used * 2);
        for near in windows {
            let between: f32 = near.iter().zip(&self.weights).map(|(s, w)| s * w).sum();
            out.extend([near[SIDE - 1] as i16, between.round() as i16]);
        }
        self.recent.drain(..used);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(samples: usize, rate: u32) -> Vec<f32> {
        let turn = 1000.0 * std::f32::consts::TAU / rate as f32;
        (0..samples)
            .map(|n| (n as f32 * turn).sin() * 10_000.0)
            .collect()
    }

    #[test]
    fn doubling_keeps_the_sound_and_its_length() {
        let known: Vec<i16> = tone(2400, SAMPLE_RATE).iter().map(|s| *s as i16).collect();
        let mut doubler = Doubler::default();
        let mut out = doubler.add(known[..1000].iter().copied(), false);
        out.extend(doubler.add(known[1000..].iter().copied(), true));
        assert_eq!(out.len(), 4800);
        let expected = tone(4800, RATE);
        for i in 100..4700 {
            let off = (f32::from(out[i]) - expected[i]).abs();
            assert!(off < 60.0, "{i}: {off}");
        }
        assert!(Doubler::default().add([].into_iter(), true).is_empty());
    }

    #[test]
    fn windows_writes_an_mp3() {
        let dir = tempfile::tempdir().unwrap();
        let (wav, mp3) = (dir.path().join("a.wav"), dir.path().join("ä.mp3"));
        let mut bytes = vec![0; HEADER_BYTES as usize];
        for s in tone(SAMPLE_RATE as usize * 2, SAMPLE_RATE) {
            bytes.extend((s as i16).to_le_bytes());
        }
        std::fs::write(&wav, bytes).unwrap();
        convert(&wav, &mp3).unwrap();
        // Two seconds at 128 kbit/s.
        let size = std::fs::metadata(&mp3).unwrap().len();
        assert!((30_000..36_000).contains(&size), "{size}");
        convert(&wav, &mp3).unwrap();
        convert(&wav, &dir.path().join("no ending")).unwrap();
        assert!(convert(&dir.path().join("none.wav"), &mp3).is_err());
    }
}
