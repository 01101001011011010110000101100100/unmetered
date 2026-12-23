//! What a camera noted in a photo (EXIF). Results keep when and with what a
//! photo was taken. Everything else stays behind, above all the place, but also
//! serial numbers, the small preview and the rotation, which is applied already.

/// Longer texts are not what these notes are for.
const MAX_BYTES: usize = 1000;
const EXIF: u16 = 0x8769;
/// Maker, model, date, artist, copyright
const MAIN: [u16; 5] = [0x010f, 0x0110, 0x0132, 0x013b, 0x8298];
/// Exposure time, aperture, sensitivity, dates with time zones and fractions of
/// a second, focal length (also as on 35 mm film), lens
const DETAILS: [u16; 14] = [
    0x829a, 0x829d, 0x8827, 0x9003, 0x9004, 0x9010, 0x9011, 0x9012, 0x920a, 0x9290, 0x9291, 0x9292,
    0xa405, 0xa434,
];

/// The notes for the result, or nothing if there are none.
pub fn kept(notes: &[u8]) -> Option<Vec<u8>> {
    let reader = Reader::new(notes)?;
    let main = reader.directory(reader.u32(4)?)?;
    let details = main.iter().find(|n| n.tag == EXIF);
    let details = details.and_then(|n| reader.directory(reader.u32(n.at)?));
    let main = reader.pick(&main, &MAIN);
    let details = reader.pick(&details.unwrap_or_default(), &DETAILS);
    if main.is_empty() && details.is_empty() {
        return None;
    }
    let mut out = notes[..4].to_vec();
    out.extend(reader.bytes32(8));
    // The address of the details is only known once the rest is written.
    let after = 8 + size(&main) + if details.is_empty() { 0 } else { 12 };
    let link = reader.bytes32(after as u32);
    let mut entries = main;
    if !details.is_empty() {
        entries.push((EXIF, 4, 1, &link)); // the highest number comes last
    }
    reader.write(&mut out, &entries);
    if !details.is_empty() {
        reader.write(&mut out, &details);
    }
    Some(out)
}

/// Tag, type, count and value
type Entry<'a> = (u16, u16, u32, &'a [u8]);

/// Of a directory with its values, which start at even addresses.
fn size(entries: &[Entry]) -> usize {
    let values = entries.iter().map(|e| e.3.len()).filter(|l| *l > 4);
    2 + entries.len() * 12 + 4 + values.map(|l| l.next_multiple_of(2)).sum::<usize>()
}

struct Note {
    tag: u16,
    kind: u16,
    count: u32,
    /// Where the value, or its address, is.
    at: usize,
}

struct Reader<'a> {
    bytes: &'a [u8],
    /// The byte order of the whole block.
    little: bool,
}

impl<'a> Reader<'a> {
    fn new(bytes: &'a [u8]) -> Option<Self> {
        let little = match bytes.get(..4)? {
            b"II*\0" => true,
            b"MM\0*" => false,
            _ => return None,
        };
        Some(Self { bytes, little })
    }

    fn u16(&self, at: usize) -> Option<u16> {
        let bytes = self.bytes.get(at..at.checked_add(2)?)?.try_into().ok()?;
        Some(if self.little {
            u16::from_le_bytes(bytes)
        } else {
            u16::from_be_bytes(bytes)
        })
    }

    fn u32(&self, at: usize) -> Option<u32> {
        let bytes = self.bytes.get(at..at.checked_add(4)?)?.try_into().ok()?;
        Some(if self.little {
            u32::from_le_bytes(bytes)
        } else {
            u32::from_be_bytes(bytes)
        })
    }

    fn bytes16(&self, value: u16) -> [u8; 2] {
        if self.little {
            value.to_le_bytes()
        } else {
            value.to_be_bytes()
        }
    }

    fn bytes32(&self, value: u32) -> [u8; 4] {
        if self.little {
            value.to_le_bytes()
        } else {
            value.to_be_bytes()
        }
    }

    fn directory(&self, at: u32) -> Option<Vec<Note>> {
        let at = at as usize;
        let count = usize::from(self.u16(at)?);
        let note = |i| {
            let at = at + 2 + i * 12;
            Some(Note {
                tag: self.u16(at)?,
                kind: self.u16(at + 2)?,
                count: self.u32(at + 4)?,
                at: at + 8,
            })
        };
        (0..count).map(note).collect()
    }

    fn pick(&self, notes: &[Note], wanted: &[u16]) -> Vec<Entry<'a>> {
        let find = |tag: &u16| {
            let note = notes.iter().find(|n| n.tag == *tag)?;
            let unit = match note.kind {
                2 => 1,      // text
                3 => 2,      // small number
                4 => 4,      // number
                5 | 10 => 8, // fraction
                _ => return None,
            };
            let length = unit * usize::try_from(note.count).ok()?;
            if length == 0 || length > MAX_BYTES {
                return None;
            }
            let at = if length > 4 {
                self.u32(note.at)? as usize
            } else {
                note.at
            };
            let value = self.bytes.get(at..at.checked_add(length)?)?;
            Some((note.tag, note.kind, note.count, value))
        };
        wanted.iter().filter_map(find).collect()
    }

    fn write(&self, out: &mut Vec<u8>, entries: &[Entry]) {
        let mut free = out.len() + 2 + entries.len() * 12 + 4;
        let mut values = Vec::new();
        out.extend(self.bytes16(entries.len() as u16));
        for (tag, kind, count, value) in entries {
            out.extend(self.bytes16(*tag));
            out.extend(self.bytes16(*kind));
            out.extend(self.bytes32(*count));
            if value.len() > 4 {
                out.extend(self.bytes32(free as u32));
                values.extend_from_slice(value);
                values.resize(values.len().next_multiple_of(2), 0);
                free += value.len().next_multiple_of(2);
            } else {
                out.extend_from_slice(value);
                out.resize(out.len() + 4 - value.len(), 0);
            }
        }
        out.extend([0; 4]); // no further directory
        out.extend(values);
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// A photo's notes: turned, from a camera, with a date and a place.
    pub fn sample(little: bool) -> Vec<u8> {
        let mut out = if little { *b"II*\0" } else { *b"MM\0*" }.to_vec();
        let start = out.clone();
        let order = Reader {
            bytes: &start,
            little,
        };
        out.extend(order.bytes32(8));
        let six = order.bytes16(6);
        let mut main: Vec<Entry> = vec![
            (0x010f, 2, 8, b"TestCam\0"),
            (0x0112, 3, 1, &six),
            (0x8825, 4, 1, &[0; 4]),
        ];
        let after = order.bytes32((8 + size(&main) + 12) as u32);
        main.insert(2, (EXIF, 4, 1, &after));
        order.write(&mut out, &main);
        let details: [Entry; 2] = [
            (0x9003, 2, 20, b"2025:07:01 10:20:30\0"),
            (0xa431, 2, 7, b"SERIAL\0"),
        ];
        order.write(&mut out, &details);
        out
    }

    #[test]
    fn date_and_camera_stay_and_the_rest_goes() {
        for little in [true, false] {
            let notes = kept(&sample(little)).unwrap();
            let reader = Reader::new(&notes).unwrap();
            let main = reader.directory(8).unwrap();
            assert_eq!(
                main.iter().map(|n| n.tag).collect::<Vec<_>>(),
                [0x010f, EXIF]
            );
            assert_eq!(reader.pick(&main, &MAIN)[0].3, b"TestCam\0");
            let details = reader.directory(reader.u32(main[1].at).unwrap()).unwrap();
            assert_eq!(details.len(), 1);
            let date = reader.pick(&details, &DETAILS)[0].3;
            assert_eq!(date, b"2025:07:01 10:20:30\0");
            // Nothing is lost the second time, when a PNG becomes a JPEG.
            assert_eq!(kept(&notes).unwrap(), notes);
        }
    }

    #[test]
    fn damaged_notes_do_no_harm() {
        let notes = sample(true);
        for length in 0..notes.len() {
            let _ = kept(&notes[..length]);
        }
        for at in 0..notes.len() {
            for value in [0, 1, 0x7f, 0xff] {
                let mut notes = notes.clone();
                notes[at] = value;
                let _ = kept(&notes);
            }
        }
    }
}
