//! Marks a saved sound as made by a computer, in a way that programs can read:
//! the IPTC "digital source type" as XMP, and a comment that players show. It
//! says nothing about the user or the text, and does not touch the sound.

use std::{
    fs::File,
    io::{self, Read, Seek, SeekFrom, Write},
    path::Path,
};
use unmetered_voice_protocol::wav::HEADER_BYTES;

const COMMENT: &str = "AI-generated speech, made with Unmetered Voice";
const PROGRAM: &str = "Unmetered Voice";
const XMP: &str = concat!(
    r#"<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>"#,
    r#"<x:xmpmeta xmlns:x="adobe:ns:meta/">"#,
    r#"<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">"#,
    r#"<rdf:Description rdf:about="" "#,
    r#"xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" "#,
    r#"Iptc4xmpExt:DigitalSourceType="#,
    r#""http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"/>"#,
    r#"</rdf:RDF></x:xmpmeta><?xpacket end="r"?>"#,
);

/// Adds the label after the sound of a WAV file that the engine wrote.
pub fn wav(path: &Path) -> io::Result<()> {
    let mut info = b"INFO".to_vec();
    info.extend(chunk(b"ICMT", format!("{COMMENT}\0").as_bytes()));
    info.extend(chunk(b"ISFT", format!("{PROGRAM}\0").as_bytes()));
    let mut label = chunk(b"LIST", &info);
    label.extend(chunk(b"_PMX", XMP.as_bytes()));

    let mut file = File::options().read(true).write(true).open(path)?;
    let mut data = [0; 4];
    file.seek(SeekFrom::Start(u64::from(HEADER_BYTES) - 4))?;
    file.read_exact(&mut data)?;
    // A sound that was stopped may have a rest that does not belong to it.
    let end = u64::from(HEADER_BYTES) + u64::from(u32::from_le_bytes(data));
    file.set_len(end)?;
    file.seek(SeekFrom::End(0))?;
    let size = u32::try_from(end + label.len() as u64 - 8);
    let size = size.map_err(|_| io::ErrorKind::FileTooLarge)?;
    file.write_all(&label)?;
    file.seek(SeekFrom::Start(4))?;
    file.write_all(&size.to_le_bytes())
}

/// Chunks have an even length.
fn chunk(name: &[u8; 4], content: &[u8]) -> Vec<u8> {
    let mut chunk = name.to_vec();
    chunk.extend((content.len() as u32).to_le_bytes());
    chunk.extend(content);
    chunk.resize(chunk.len().next_multiple_of(2), 0);
    chunk
}

/// Adds the label to the ID3 tag before the sound. Windows writes a small one,
/// and a second one would confuse players.
pub fn mp3(path: &Path) -> io::Result<()> {
    let mut file = File::options().read(true).write(true).open(path)?;
    add_id3(&mut file)
}

fn add_id3(file: &mut (impl Read + Write + Seek)) -> io::Result<()> {
    let mut start = Vec::new();
    file.seek(SeekFrom::Start(0))?;
    Read::by_ref(file).take(10).read_to_end(&mut start)?;
    let (header, others) = match start[..] {
        [b'I', b'D', b'3', 3, 0, 0, a, b, c, d] => {
            let size = [a, b, c, d].iter().fold(0, |n, b| n << 7 | u32::from(*b));
            (10, size)
        }
        _ => (0, 0),
    };
    replace_start(file, header, &id3(others))
}

/// The start of an ID3 tag of version 2.3, followed by `others` bytes of frames.
fn id3(others: u32) -> Vec<u8> {
    // The first byte says Latin text. A comment has a language and a title.
    let mut frames = frame(b"TSSE", format!("\0{PROGRAM}").as_bytes());
    frames.extend(frame(b"COMM", format!("\0eng\0{COMMENT}").as_bytes()));
    frames.extend(frame(b"PRIV", format!("XMP\0{XMP}").as_bytes()));
    let size = frames.len() as u32 + others;
    let mut tag = b"ID3\x03\0\0".to_vec();
    // Seven bits in each byte.
    tag.extend([21, 14, 7, 0].map(|shift| (size >> shift) as u8 & 0x7f));
    tag.extend(frames);
    tag
}

fn frame(name: &[u8; 4], content: &[u8]) -> Vec<u8> {
    let mut frame = name.to_vec();
    frame.extend((content.len() as u32).to_be_bytes());
    frame.extend([0, 0]);
    frame.extend(content);
    frame
}

/// Replaces the first `old` bytes with more bytes. Moves the rest block by block
/// from the end.
fn replace_start(file: &mut (impl Read + Write + Seek), old: u64, new: &[u8]) -> io::Result<()> {
    let mut block = vec![0; 1 << 20];
    let mut left = file.seek(SeekFrom::End(0))?;
    while left > old {
        let length = (left - old).min(block.len() as u64);
        left -= length;
        let block = &mut block[..length as usize];
        file.seek(SeekFrom::Start(left))?;
        file.read_exact(block)?;
        file.seek(SeekFrom::Start(left - old + new.len() as u64))?;
        file.write_all(block)?;
    }
    file.seek(SeekFrom::Start(0))?;
    file.write_all(new)
}

#[cfg(test)]
mod tests {
    use super::*;
    use unmetered_voice_protocol::wav as sound;

    #[test]
    fn a_wav_keeps_its_sound_and_has_whole_chunks() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.wav");
        sound::write(&path, &[1, -2, 3]).unwrap();
        let before = std::fs::read(&path).unwrap();
        std::fs::write(&path, [&before[..], b"rest"].concat()).unwrap();
        wav(&path).unwrap();
        let after = std::fs::read(&path).unwrap();
        assert_eq!(after[8..before.len()], before[8..]);

        let size = |at: usize| u32::from_le_bytes(after[at..at + 4].try_into().unwrap()) as usize;
        assert_eq!(size(4), after.len() - 8);
        let (mut at, mut names) = (12, Vec::new());
        while at < after.len() {
            names.push(&after[at..at + 4]);
            at += 8 + size(at + 4).next_multiple_of(2);
        }
        assert_eq!(at, after.len());
        assert_eq!(names, [b"fmt ", b"data", b"LIST", b"_PMX"]);
        let text = String::from_utf8_lossy(&after);
        assert!(text.contains(COMMENT) && text.contains("trainedAlgorithmicMedia"));
    }

    /// The names of the frames, and where the sound starts.
    fn read_tag(file: &[u8]) -> (Vec<&[u8]>, usize) {
        assert_eq!(file[..6], *b"ID3\x03\0\0");
        let end = 10 + file[6..10].iter().fold(0, |n, b| n << 7 | usize::from(*b));
        let (mut at, mut names) = (10, Vec::new());
        // Zeros may fill the rest.
        while at < end && file[at] != 0 {
            names.push(&file[at..at + 4]);
            let size = u32::from_be_bytes(file[at + 4..at + 8].try_into().unwrap());
            at += 10 + size as usize;
        }
        assert!(at <= end && file[at..end].iter().all(|b| *b == 0));
        (names, end)
    }

    #[test]
    fn an_mp3_has_one_tag_and_keeps_its_sound() {
        // More than one block, and not a whole number of them.
        let old: Vec<u8> = (0..2_500_000u32).map(|n| (n % 251) as u8).collect();
        let mut file = io::Cursor::new(old.clone());
        add_id3(&mut file).unwrap();
        let (names, sound) = read_tag(file.get_ref());
        assert_eq!(names, [b"TSSE", b"COMM", b"PRIV"]);
        assert!(file.get_ref()[sound..] == old);

        // The frames of a tag that is there are kept.
        add_id3(&mut file).unwrap();
        let (names, sound) = read_tag(file.get_ref());
        assert_eq!(names.len(), 6);
        assert!(file.get_ref()[sound..] == old);

        let mut short = io::Cursor::new(vec![1, 2]);
        add_id3(&mut short).unwrap();
        assert!(short.get_ref().ends_with(&[1, 2]));
    }

    #[cfg(windows)]
    #[test]
    fn the_mp3_of_windows_gets_no_second_tag() {
        let dir = tempfile::tempdir().unwrap();
        let (from, to) = (dir.path().join("a.wav"), dir.path().join("a.mp3"));
        sound::write(&from, &[500; 24_000]).unwrap();
        crate::mp3::convert(&from, &to).unwrap();
        mp3(&to).unwrap();
        let file = std::fs::read(&to).unwrap();
        let (names, sound) = read_tag(&file);
        assert!(names.contains(&&b"PRIV"[..]), "{names:?}");
        assert_eq!(file[sound], 0xff);
    }
}
