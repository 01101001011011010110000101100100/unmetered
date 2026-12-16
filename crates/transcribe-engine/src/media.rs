//! Reads the first audio track of a media file, mostly through Windows Media
//! Foundation, which also converts it to 16 kHz.

use crate::{
    audio::{SAMPLE_RATE, append_mono},
    ogg,
};
use std::{
    fs::File,
    io::{BufReader, Read, Seek},
    path::Path,
};
use unmetered_transcribe_protocol::Failure;
use windows::{
    Win32::{
        Media::MediaFoundation::*,
        System::Com::{
            COINIT_MULTITHREADED, CoInitializeEx, StructuredStorage::PropVariantToUInt64,
        },
    },
    core::{HSTRING, Result as WinResult},
};

const AUDIO: u32 = MF_SOURCE_READER_FIRST_AUDIO_STREAM.0 as u32;

pub trait Reader {
    /// `None` when the file does not say.
    fn duration_ms(&self) -> Option<u64>;
    /// Position of the first sample. Known after the first `read`.
    fn start_ms(&self) -> u64;
    /// Appends mono audio. Returns false at the end of the file.
    fn read(&mut self, out: &mut Vec<f32>) -> Result<bool, Failure>;
}

pub fn open(path: &Path) -> Result<Box<dyn Reader>, Failure> {
    // Windows reports a missing file like a damaged one.
    let mut file = File::open(path).map_err(|_| Failure::Unreadable)?;
    let mut magic = [0; 4];
    // The content decides, as voice messages have all kinds of names.
    if file.read_exact(&mut magic).is_ok() && magic == *ogg::MAGIC {
        file.rewind().map_err(|_| Failure::Unreadable)?;
        return Ok(Box::new(ogg::Reader::open(BufReader::new(file))?));
    }
    drop(file);
    Ok(Box::new(Windows::open(path)?))
}

struct Windows {
    reader: IMFSourceReader,
    channels: usize,
    duration_ms: Option<u64>,
    /// Video files can start their sound later than the picture.
    start_ms: Option<u64>,
}

impl Windows {
    fn open(path: &Path) -> Result<Self, Failure> {
        // SAFETY: called once on this thread, which also does all the reading.
        // The process ends right after, so nothing has to be shut down.
        let reader = unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED)
                .ok()
                .and_then(|()| MFStartup(MF_VERSION, MFSTARTUP_LITE))
                .and_then(|()| MFCreateSourceReaderFromURL(&HSTRING::from(path.as_os_str()), None))
        }
        .map_err(|_| Failure::Unsupported)?;
        // SAFETY: `reader` is a live object; indexes are documented constants.
        unsafe {
            reader
                .SetStreamSelection(MF_SOURCE_READER_ALL_STREAMS.0 as u32, false)
                .map_err(|_| Failure::Unsupported)?;
            reader
                .SetStreamSelection(AUDIO, true)
                .map_err(|_| Failure::NoAudio)?;
        }
        request_format(&reader).map_err(|_| Failure::Unsupported)?;
        Ok(Self {
            channels: channels(&reader)?,
            duration_ms: duration_ms(&reader),
            start_ms: None,
            reader,
        })
    }
}

impl Reader for Windows {
    fn duration_ms(&self) -> Option<u64> {
        self.duration_ms
    }

    fn start_ms(&self) -> u64 {
        self.start_ms.unwrap_or(0)
    }

    fn read(&mut self, out: &mut Vec<f32>) -> Result<bool, Failure> {
        let mut flags = 0;
        let mut time = 0;
        let mut sample = None;
        // SAFETY: all pointers refer to locals that outlive the call.
        unsafe {
            self.reader.ReadSample(
                AUDIO,
                0,
                None,
                Some(&mut flags),
                Some(&mut time),
                Some(&mut sample),
            )
        }
        .map_err(|_| Failure::Unsupported)?;
        let has = |flag: MF_SOURCE_READER_FLAG| flags & flag.0 as u32 != 0;
        if has(MF_SOURCE_READERF_ERROR) {
            return Err(Failure::Unsupported);
        }
        if has(MF_SOURCE_READERF_CURRENTMEDIATYPECHANGED) {
            self.channels = channels(&self.reader)?;
        }
        if let Some(sample) = sample {
            // The time counts in units of 100 ns.
            self.start_ms
                .get_or_insert(u64::try_from(time).unwrap_or(0) / 10_000);
            copy(&sample, self.channels, out).map_err(|_| Failure::Unsupported)?;
        }
        Ok(!has(MF_SOURCE_READERF_ENDOFSTREAM))
    }
}

/// Asks for 16 kHz floats and keeps the channel count, which we mix ourselves.
fn request_format(reader: &IMFSourceReader) -> WinResult<()> {
    // SAFETY: plain calls on live objects with documented attribute types.
    unsafe {
        let channels = reader
            .GetNativeMediaType(AUDIO, 0)?
            .GetUINT32(&MF_MT_AUDIO_NUM_CHANNELS)?;
        let format = MFCreateMediaType()?;
        format.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
        format.SetGUID(&MF_MT_SUBTYPE, &MFAudioFormat_Float)?;
        format.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, 32)?;
        format.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, SAMPLE_RATE as u32)?;
        format.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, channels)?;
        format.SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, 4 * channels)?;
        format.SetUINT32(
            &MF_MT_AUDIO_AVG_BYTES_PER_SECOND,
            4 * channels * SAMPLE_RATE as u32,
        )?;
        reader.SetCurrentMediaType(AUDIO, None, &format)
    }
}

/// Checks what Windows really delivers, so wrong audio is never transcribed.
fn channels(reader: &IMFSourceReader) -> Result<usize, Failure> {
    // SAFETY: plain calls on live objects.
    let format = unsafe {
        reader.GetCurrentMediaType(AUDIO).and_then(|f| {
            Ok((
                f.GetGUID(&MF_MT_SUBTYPE)?,
                f.GetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND)?,
                f.GetUINT32(&MF_MT_AUDIO_NUM_CHANNELS)?,
            ))
        })
    };
    match format {
        Ok((format, rate, channels @ 1..=64))
            if format == MFAudioFormat_Float && u64::from(rate) == SAMPLE_RATE =>
        {
            Ok(channels as usize)
        }
        _ => Err(Failure::Unsupported),
    }
}

fn duration_ms(reader: &IMFSourceReader) -> Option<u64> {
    // SAFETY: the returned value is owned and read before it is dropped.
    let units = unsafe {
        let value = reader
            .GetPresentationAttribute(MF_SOURCE_READER_MEDIASOURCE.0 as u32, &MF_PD_DURATION)
            .ok()?;
        PropVariantToUInt64(&value).ok()?
    };
    Some(units / 10_000).filter(|ms| *ms > 0)
}

fn copy(sample: &IMFSample, channels: usize, out: &mut Vec<f32>) -> WinResult<()> {
    // SAFETY: between Lock and Unlock, `data` points to `len` readable bytes.
    unsafe {
        let buffer = sample.ConvertToContiguousBuffer()?;
        let mut data = std::ptr::null_mut();
        let mut len = 0;
        buffer.Lock(&mut data, None, Some(&mut len))?;
        if !data.is_null() {
            append_mono(
                std::slice::from_raw_parts(data, len as usize),
                channels,
                out,
            );
        }
        buffer.Unlock()
    }
}
