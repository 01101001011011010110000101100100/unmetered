//! The one kind of sound file that the app and its engine exchange: 16 bit, one
//! channel, `SAMPLE_RATE`.

use crate::SAMPLE_RATE;
use std::{
    fs,
    io::{self, Write},
    path::Path,
};

pub const HEADER_BYTES: u32 = 44;
pub const SAMPLE_BYTES: u32 = 2;

pub fn header(data_bytes: u32) -> Vec<u8> {
    let mut header = Vec::with_capacity(HEADER_BYTES as usize);
    header.extend(b"RIFF");
    header.extend((data_bytes + HEADER_BYTES - 8).to_le_bytes());
    header.extend(b"WAVEfmt ");
    header.extend(16u32.to_le_bytes());
    header.extend(1u16.to_le_bytes()); // PCM
    header.extend(1u16.to_le_bytes()); // channels
    header.extend(SAMPLE_RATE.to_le_bytes());
    header.extend((SAMPLE_RATE * SAMPLE_BYTES).to_le_bytes());
    header.extend((SAMPLE_BYTES as u16).to_le_bytes());
    header.extend(16u16.to_le_bytes());
    header.extend(b"data");
    header.extend(data_bytes.to_le_bytes());
    header
}

/// Keeps only the first samples of a file, whose header may be wrong.
pub fn cut(path: &Path, samples: u64) -> io::Result<()> {
    let bytes = data_bytes(samples)?;
    let mut file = fs::File::options().write(true).open(path)?;
    file.set_len(u64::from(HEADER_BYTES) + u64::from(bytes))?;
    file.write_all(&header(bytes))
}

/// Fails for sounds longer than the format allows, about 24 hours.
pub fn data_bytes(samples: u64) -> io::Result<u32> {
    let bytes = samples.checked_mul(u64::from(SAMPLE_BYTES));
    let bytes = bytes.and_then(|b| u32::try_from(b).ok());
    let bytes = bytes.filter(|b| *b <= u32::MAX - HEADER_BYTES);
    bytes.ok_or_else(|| io::ErrorKind::FileTooLarge.into())
}

/// How many samples a file has room for, whatever its header says.
pub fn samples(path: &Path) -> io::Result<u64> {
    let bytes = fs::metadata(path)?.len();
    Ok(bytes.saturating_sub(u64::from(HEADER_BYTES)) / u64::from(SAMPLE_BYTES))
}

/// For short sounds, as everything is in memory.
pub fn write(path: &Path, samples: &[i16]) -> io::Result<()> {
    let mut file = header(data_bytes(samples.len() as u64)?);
    file.extend(samples.iter().flat_map(|s| s.to_le_bytes()));
    fs::write(path, file)
}

/// Reads only what `write` or the engine made.
pub fn read(path: &Path) -> io::Result<Vec<i16>> {
    let file = fs::read(path)?;
    let (head, data) = file
        .split_at_checked(HEADER_BYTES as usize)
        .ok_or(io::ErrorKind::InvalidData)?;
    if u32::try_from(data.len()).is_ok_and(|bytes| bytes < u32::MAX - HEADER_BYTES)
        && head == header(data.len() as u32)
    {
        let samples = data.as_chunks().0.iter();
        Ok(samples.map(|s| i16::from_le_bytes(*s)).collect())
    } else {
        Err(io::ErrorKind::InvalidData.into())
    }
}
