//! Reads Opus and Vorbis sound from Ogg files, such as voice messages. Windows
//! can only do this with an extra from its store, so the app brings its own.

use crate::{audio::SAMPLE_RATE, media, resample::Resampler};
use ::ogg::{PacketReader, reading::OggReadError};
use lewton::{
    audio::{PreviousWindowRight, read_audio_packet_generic},
    header::{IdentHeader, SetupHeader, read_header_ident, read_header_setup},
};
use opusic_sys as opus;
use std::{
    io::{Read, Seek, SeekFrom},
    panic::{AssertUnwindSafe, catch_unwind},
    ptr::NonNull,
};
use unmetered_transcribe_protocol::Failure;

pub const MAGIC: &[u8; 4] = b"OggS";
/// The last page, at most 64 KB long, says how long the sound is.
const TAIL: u64 = 128 * 1024;
/// Opus counts in this rate, whatever the original was.
const OPUS_RATE: u64 = 48_000;
/// The longest packet Opus allows, 120 ms.
const OPUS_FRAMES: usize = SAMPLE_RATE as usize * 120 / 1000;

pub struct Reader<T: Read + Seek> {
    packets: PacketReader<T>,
    /// The sound being read. Anything else in the file is ignored.
    stream: Option<Stream>,
    duration_ms: Option<u64>,
}

struct Stream {
    serial: u32,
    decoder: Decoder,
    /// It has gone on after introducing itself.
    begun: bool,
}

enum Decoder {
    Opus(Opus),
    Vorbis(Box<Vorbis>),
}

impl<T: Read + Seek> Reader<T> {
    pub fn open(mut file: T) -> Result<Self, Failure> {
        let tail = tail(&mut file).map_err(|_| Failure::Unreadable)?;
        let mut packets = PacketReader::new(file);
        let mut other_sound = false;
        // Every stream introduces itself before the first one goes on.
        while let Some(packet) = packets.read_packet().map_err(reason)? {
            if !packet.first_in_stream() {
                break;
            }
            if let Some(decoder) = Decoder::new(&packet.data)? {
                let serial = packet.stream_serial();
                return Ok(Self {
                    duration_ms: last_position(&tail, serial)
                        .map(|position| decoder.position_ms(position))
                        .filter(|ms| *ms > 0),
                    packets,
                    stream: Some(Stream::new(serial, decoder)),
                });
            }
            other_sound |= packet.data.starts_with(b"\x7fFLAC");
            other_sound |= packet.data.starts_with(b"Speex");
        }
        Err(if other_sound {
            Failure::Unsupported
        } else {
            Failure::NoAudio
        })
    }
}

impl<T: Read + Seek> media::Reader for Reader<T> {
    fn duration_ms(&self) -> Option<u64> {
        self.duration_ms
    }

    fn start_ms(&self) -> u64 {
        0
    }

    fn read(&mut self, out: &mut Vec<f32>) -> Result<bool, Failure> {
        let Some(packet) = self.packets.read_packet().map_err(reason)? else {
            if let Some(stream) = &mut self.stream {
                stream.decoder.finish(out);
            }
            return Ok(false);
        };
        let serial = packet.stream_serial();
        if packet.first_in_stream() {
            // Radio recordings can be several files one after another. A second
            // sound that plays at the same time comes before either goes on.
            if self.stream.as_ref().is_none_or(|stream| stream.begun)
                && let Some(decoder) = Decoder::new(&packet.data)?
                && let Some(mut last) = self.stream.replace(Stream::new(serial, decoder))
            {
                last.decoder.finish(out);
            }
        } else if let Some(stream) = &mut self.stream
            && stream.serial == serial
        {
            stream.begun = true;
            stream.decoder.decode(&packet.data, out)?;
        }
        Ok(true)
    }
}

impl Stream {
    fn new(serial: u32, decoder: Decoder) -> Self {
        Self {
            serial,
            decoder,
            begun: false,
        }
    }
}

impl Decoder {
    /// `None` when this is not the beginning of Opus or Vorbis sound.
    fn new(head: &[u8]) -> Result<Option<Self>, Failure> {
        if head.starts_with(b"OpusHead") {
            return Opus::new(head).map(|opus| Some(Self::Opus(opus)));
        }
        if head.starts_with(b"\x01vorbis") {
            let vorbis = Vorbis::new(head)?;
            return Ok(Some(Self::Vorbis(Box::new(vorbis))));
        }
        Ok(None)
    }

    fn decode(&mut self, packet: &[u8], out: &mut Vec<f32>) -> Result<(), Failure> {
        match self {
            Self::Opus(opus) => opus.decode(packet, out),
            Self::Vorbis(vorbis) => vorbis.decode(packet, out),
        }
    }

    fn finish(&mut self, out: &mut Vec<f32>) {
        if let Self::Vorbis(vorbis) = self {
            vorbis.resampler.finish(out);
        }
    }

    fn position_ms(&self, position: u64) -> u64 {
        let (samples, rate) = match self {
            Self::Opus(opus) => (position.saturating_sub(opus.skip_48k), OPUS_RATE),
            Self::Vorbis(vorbis) => (position, u64::from(vorbis.ident.audio_sample_rate)),
        };
        (u128::from(samples) * 1000 / u128::from(rate)) as u64
    }
}

struct Opus {
    decoder: NonNull<opus::OpusMSDecoder>,
    channels: usize,
    gain: f32,
    /// What the encoder added to the front, in samples of 48 kHz.
    skip_48k: u64,
    /// The same in our rate, as far as it is still to come.
    skip: usize,
    /// The second packet holds only names and such.
    tags_seen: bool,
    buffer: Vec<f32>,
}

impl Opus {
    /// The header is described in RFC 7845, section 5.1.
    fn new(head: &[u8]) -> Result<Self, Failure> {
        let byte = |at: usize| head.get(at).copied().ok_or(Failure::Unsupported);
        let pair = |at: usize| Ok::<_, Failure>([byte(at)?, byte(at + 1)?]);
        let channels = byte(9)?;
        let skip_48k = u64::from(u16::from_le_bytes(pair(10)?));
        let gain = f32::from(i16::from_le_bytes(pair(16)?)) / 256.0;
        let (streams, coupled, mapping) = match byte(18)? {
            0 if matches!(channels, 1 | 2) => (1, channels - 1, &[0, 1][..]),
            1 | 2 | 255 => (byte(19)?, byte(20)?, head.get(21..).unwrap_or_default()),
            _ => return Err(Failure::Unsupported),
        };
        let supported = byte(8)? < 16 && channels > 0 && mapping.len() >= usize::from(channels);
        if !supported {
            return Err(Failure::Unsupported);
        }
        let mut error = 0;
        // SAFETY: `mapping` has an entry for every channel. The library checks
        // all values and returns null if it does not accept them.
        let decoder = unsafe {
            opus::opus_multistream_decoder_create(
                SAMPLE_RATE as i32,
                channels.into(),
                streams.into(),
                coupled.into(),
                mapping.as_ptr(),
                &mut error,
            )
        };
        let channels = usize::from(channels);
        Ok(Self {
            decoder: NonNull::new(decoder).ok_or(Failure::Unsupported)?,
            channels,
            gain: 10f32.powf(gain / 20.0),
            skip_48k,
            skip: (skip_48k * SAMPLE_RATE / OPUS_RATE) as usize,
            tags_seen: false,
            buffer: vec![0.0; OPUS_FRAMES * channels],
        })
    }

    fn decode(&mut self, packet: &[u8], out: &mut Vec<f32>) -> Result<(), Failure> {
        if !self.tags_seen {
            self.tags_seen = true;
            return Ok(());
        }
        let length = i32::try_from(packet.len()).map_err(|_| Failure::Unsupported)?;
        // SAFETY: the decoder is live, `packet` has `length` bytes, and `buffer`
        // has room for OPUS_FRAMES samples of every channel.
        let frames = unsafe {
            opus::opus_multistream_decode_float(
                self.decoder.as_ptr(),
                packet.as_ptr(),
                length,
                self.buffer.as_mut_ptr(),
                OPUS_FRAMES as i32,
                0,
            )
        };
        let frames = usize::try_from(frames).map_err(|_| Failure::Unsupported)?;
        let skipped = self.skip.min(frames);
        self.skip -= skipped;
        let sound = &self.buffer[skipped * self.channels..frames * self.channels];
        let scale = self.gain / self.channels as f32;
        out.extend(
            sound
                .chunks_exact(self.channels)
                .map(|frame| frame.iter().sum::<f32>() * scale),
        );
        Ok(())
    }
}

impl Drop for Opus {
    fn drop(&mut self) {
        // SAFETY: created in `new` and not used afterwards.
        unsafe { opus::opus_multistream_decoder_destroy(self.decoder.as_ptr()) }
    }
}

struct Vorbis {
    ident: IdentHeader,
    /// Arrives in the third packet.
    setup: Option<SetupHeader>,
    previous: PreviousWindowRight,
    resampler: Resampler,
}

impl Vorbis {
    fn new(head: &[u8]) -> Result<Self, Failure> {
        let ident = guarded(|| read_header_ident(head))?;
        Ok(Self {
            resampler: Resampler::new(ident.audio_sample_rate).ok_or(Failure::Unsupported)?,
            ident,
            setup: None,
            previous: PreviousWindowRight::new(),
        })
    }

    fn decode(&mut self, packet: &[u8], out: &mut Vec<f32>) -> Result<(), Failure> {
        let ident = &self.ident;
        let Some(setup) = &self.setup else {
            if packet.starts_with(b"\x05vorbis") {
                let sizes = (ident.blocksize_0, ident.blocksize_1);
                let read = || read_header_setup(packet, ident.audio_channels, sizes);
                self.setup = Some(guarded(read)?);
            }
            return Ok(());
        };
        let previous = &mut self.previous;
        let sound: Vec<Vec<f32>> =
            guarded(|| read_audio_packet_generic(ident, setup, packet, previous))?;
        let frames = sound.iter().map(Vec::len).min().unwrap_or(0);
        let scale = 1.0 / sound.len().max(1) as f32;
        let mono: Vec<f32> = (0..frames)
            .map(|at| sound.iter().map(|channel| channel[at]).sum::<f32>() * scale)
            .collect();
        self.resampler.push(&mono, out);
        Ok(())
    }
}

/// A damaged file must not look like a crash of the engine.
fn guarded<R, E>(read: impl FnOnce() -> Result<R, E>) -> Result<R, Failure> {
    match catch_unwind(AssertUnwindSafe(read)) {
        Ok(Ok(value)) => Ok(value),
        _ => Err(Failure::Unsupported),
    }
}

fn reason(error: OggReadError) -> Failure {
    use std::io::ErrorKind::{InvalidData, UnexpectedEof};
    match error {
        OggReadError::ReadError(e) if !matches!(e.kind(), InvalidData | UnexpectedEof) => {
            Failure::Unreadable
        }
        _ => Failure::Unsupported,
    }
}

fn tail(file: &mut (impl Read + Seek)) -> std::io::Result<Vec<u8>> {
    let length = file.seek(SeekFrom::End(0))?;
    file.seek(SeekFrom::Start(length.saturating_sub(TAIL)))?;
    let mut tail = Vec::new();
    file.read_to_end(&mut tail)?;
    file.rewind()?;
    Ok(tail)
}

/// The position at the end of the last page of a stream (RFC 3533, section 6).
fn last_position(tail: &[u8], serial: u32) -> Option<u64> {
    tail.windows(18)
        .rev()
        .filter(|page| page.starts_with(MAGIC) && page[14..18] == serial.to_le_bytes())
        .filter_map(|page| page[6..14].try_into().ok().map(i64::from_le_bytes))
        // Pages on which no packet ends say -1.
        .find_map(|position| u64::try_from(position).ok())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::media::Reader as _;
    use std::io::Cursor;

    /// One second of a 440 Hz tone each, the second one in stereo.
    const FILES: [&[u8]; 2] = [
        include_bytes!("../fixtures/tone.opus"),
        include_bytes!("../fixtures/tone.ogg"),
    ];

    fn read(file: &[u8]) -> Result<(Option<u64>, Vec<f32>), Failure> {
        let mut reader = Reader::open(Cursor::new(file))?;
        let mut out = Vec::new();
        while reader.read(&mut out)? {}
        Ok((reader.duration_ms(), out))
    }

    #[test]
    fn opus_and_vorbis_are_read() {
        for file in FILES {
            let (duration, out) = read(file).unwrap();
            assert!(duration.unwrap().abs_diff(1000) < 30, "{duration:?}");
            assert!(out.len().abs_diff(16_000) < 800, "{}", out.len());
            let middle = &out[4_000..12_000];
            assert!(middle.iter().any(|s| *s > 0.3));
            // Rises through zero once per wave: 440 times a second.
            let waves = middle.windows(2).filter(|w| w[0] < 0.0 && w[1] >= 0.0);
            assert!(waves.count().abs_diff(220) < 3);
        }
    }

    #[test]
    fn files_one_after_another_are_all_read() {
        let (_, out) = read(&FILES.concat()).unwrap();
        assert!(out.len().abs_diff(32_000) < 1_600, "{}", out.len());
    }

    #[test]
    fn cut_files_are_refused() {
        for file in FILES {
            for end in (0..file.len() - 1).step_by(97) {
                // A cut between two pages cannot be noticed.
                if let Ok((_, out)) = read(&file[..end]) {
                    assert!(out.len() < 17_000);
                }
            }
            assert_eq!(
                read(&file[..file.len() - 9]).err(),
                Some(Failure::Unsupported)
            );
        }
    }

    /// Past the checksums of the container, as a hostile file could be.
    #[test]
    fn damaged_sound_neither_crashes_nor_grows() {
        for file in FILES {
            let mut reader = PacketReader::new(Cursor::new(file));
            let mut packets = Vec::new();
            while let Some(packet) = reader.read_packet().unwrap() {
                packets.push(packet.data);
            }
            let mut random = 7u32;
            let mut next = |below: usize| {
                random = random.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                (random >> 8) as usize % below
            };
            for _ in 0..400 {
                let mut packets = packets.clone();
                let which = next(packets.len());
                let packet = &mut packets[which];
                for _ in 0..=next(4) {
                    if !packet.is_empty() {
                        let at = next(packet.len());
                        packet[at] = next(256) as u8;
                    }
                }
                packet.truncate(next(packet.len() * 4 + 1));
                let Ok(Some(mut decoder)) = Decoder::new(&packets[0]) else {
                    continue;
                };
                let mut out = Vec::new();
                for packet in &packets[1..] {
                    if decoder.decode(packet, &mut out).is_err() {
                        break;
                    }
                }
                assert!(out.len() < 500_000, "{}", out.len());
            }
        }
    }

    #[test]
    fn other_content_is_named_correctly() {
        let page = |head: &[u8]| {
            let mut file = Vec::new();
            let mut writer = ::ogg::PacketWriter::new(&mut file);
            let end = ::ogg::PacketWriteEndInfo::EndStream;
            writer.write_packet(head.to_vec(), 1, end, 0).unwrap();
            file
        };
        assert_eq!(read(&page(b"\x7fFLAC")).err(), Some(Failure::Unsupported));
        assert_eq!(read(&page(b"\x80theora")).err(), Some(Failure::NoAudio));
        // A header that ends too early.
        assert_eq!(read(&page(b"OpusHead")).err(), Some(Failure::Unsupported));
    }
}
