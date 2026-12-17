//! Turns a transcript into plain text or subtitles.

use crate::Segment;
use serde::Deserialize;
use std::fmt::Write;

#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Txt,
    Srt,
    Vtt,
}

impl Format {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Txt => "txt",
            Self::Srt => "srt",
            Self::Vtt => "vtt",
        }
    }
}

/// Common subtitle limits: two lines of 42 characters.
const LINE_CHARS: usize = 42;
const CUE_LINES: usize = 2;
/// A longer pause starts a new paragraph in plain text.
const PARAGRAPH_GAP_MS: u64 = 2000;

/// `speakers` are the names that the segments refer to.
pub fn export(segments: &[Segment], speakers: &[String], format: Format) -> String {
    match format {
        Format::Txt => text(segments, speakers),
        Format::Srt => srt(segments, speakers),
        Format::Vtt => vtt(segments, speakers),
    }
}

fn name<'a>(segment: &Segment, speakers: &'a [String]) -> Option<&'a str> {
    speakers.get(segment.speaker?).map(String::as_str)
}

fn text(segments: &[Segment], speakers: &[String]) -> String {
    let mut out = String::new();
    let mut previous: Option<&Segment> = None;
    for s in segments.iter().filter(|s| !s.text.trim().is_empty()) {
        // Segments bring their own leading space in languages that use one.
        let changed = previous.is_none_or(|p| p.speaker != s.speaker);
        let paused =
            previous.is_some_and(|p| s.start_ms.saturating_sub(p.end_ms) >= PARAGRAPH_GAP_MS);
        if changed || paused {
            out.truncate(out.trim_end().len());
            if !out.is_empty() {
                out.push_str("\n\n");
            }
            if let Some(name) = name(s, speakers).filter(|_| changed) {
                let _ = write!(out, "{name}: ");
            }
            out.push_str(s.text.trim_start());
        } else {
            out.push_str(&s.text);
        }
        previous = Some(s);
    }
    out.truncate(out.trim_end().len());
    if !out.is_empty() {
        out.push('\n');
    }
    out
}

fn srt(segments: &[Segment], speakers: &[String]) -> String {
    let mut out = String::new();
    let mut previous = None;
    let cues = segments.iter().flat_map(|s| {
        let mut s = s.clone();
        // The format has no place for names, so they are part of the text.
        if let Some(name) = name(&s, speakers).filter(|_| previous != s.speaker) {
            s.text = format!("{name}: {}", s.text.trim_start());
        }
        previous = s.speaker;
        split_cue(&s)
    });
    for (i, cue) in cues.enumerate() {
        let (start, end) = (time(cue.start_ms, ','), time(cue.end_ms, ','));
        // Players would read an arrow in the text as a new time line.
        let text = cue.text.replace("-->", "->");
        let _ = write!(out, "{}\n{start} --> {end}\n{text}\n\n", i + 1);
    }
    out
}

fn vtt(segments: &[Segment], speakers: &[String]) -> String {
    let safe = |text: &str| {
        text.replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
    };
    let mut out = String::from("WEBVTT\n\n");
    for cue in segments.iter().flat_map(split_cue) {
        let (start, end) = (time(cue.start_ms, '.'), time(cue.end_ms, '.'));
        let text = match name(&cue, speakers) {
            Some(name) => format!("<v {}>{}", safe(name), safe(&cue.text)),
            None => safe(&cue.text),
        };
        let _ = write!(out, "{start} --> {end}\n{text}\n\n");
    }
    out
}

fn time(ms: u64, separator: char) -> String {
    let (h, m, s) = (ms / 3_600_000, ms / 60_000 % 60, ms / 1000 % 60);
    format!("{h:02}:{m:02}:{s:02}{separator}{:03}", ms % 1000)
}

/// Splits a long segment into readable cues. Whisper gives times for whole
/// segments only, so each part gets a share of the time by its length.
fn split_cue(segment: &Segment) -> Vec<Segment> {
    let lines = wrap(&segment.text);
    let total: usize = lines.iter().map(|l| chars(l)).sum();
    let duration = segment.end_ms.saturating_sub(segment.start_ms);
    let mut done = 0;
    lines
        .chunks(CUE_LINES)
        .map(|cue| {
            let start = done;
            done += cue.iter().map(|l| chars(l)).sum::<usize>();
            let at = |part: usize| segment.start_ms + duration * part as u64 / total as u64;
            Segment {
                start_ms: at(start),
                end_ms: at(done),
                text: cue.join("\n"),
                speaker: segment.speaker,
            }
        })
        .collect()
}

fn chars(text: &str) -> usize {
    text.chars().count()
}

/// Breaks text into lines, between words where there are any. Never returns
/// empty lines.
fn wrap(text: &str) -> Vec<String> {
    let mut lines: Vec<String> = Vec::new();
    for word in text.split_whitespace() {
        match lines.last_mut() {
            Some(line) if chars(line) + 1 + chars(word) <= LINE_CHARS => {
                line.push(' ');
                line.push_str(word);
            }
            _ => {
                // Languages without spaces arrive as one long "word".
                let letters: Vec<char> = word.chars().collect();
                lines.extend(
                    letters
                        .chunks(LINE_CHARS)
                        .map(|c| c.iter().collect::<String>()),
                );
            }
        }
    }
    lines
}

#[cfg(test)]
mod tests {
    use super::*;

    fn segment(start_ms: u64, end_ms: u64, text: &str) -> Segment {
        Segment {
            start_ms,
            end_ms,
            text: text.into(),
            speaker: None,
        }
    }

    fn export(segments: &[Segment], format: Format) -> String {
        super::export(segments, &[], format)
    }

    #[test]
    fn names_stand_where_the_speaker_changes() {
        let mut segments = [
            segment(0, 1000, " Hello."),
            segment(1000, 2000, " How are you?"),
            segment(2000, 3000, " Fine."),
            segment(8000, 9000, " And you?"),
        ];
        for (segment, speaker) in segments.iter_mut().zip([0, 0, 1, 1]) {
            segment.speaker = Some(speaker);
        }
        let export = |format| {
            let names = ["Anna".to_owned(), "B <3".to_owned()];
            super::export(&segments, &names, format)
        };
        assert_eq!(
            export(Format::Txt),
            "Anna: Hello. How are you?\n\nB <3: Fine.\n\nAnd you?\n"
        );
        let srt = export(Format::Srt);
        let texts: Vec<_> = srt.lines().skip(2).step_by(4).collect();
        assert_eq!(
            texts,
            ["Anna: Hello.", "How are you?", "B <3: Fine.", "And you?"]
        );
        let vtt = export(Format::Vtt);
        assert!(vtt.contains("\n<v Anna>How are you?\n"));
        assert!(vtt.contains("\n<v B &lt;3>Fine.\n"));
    }

    #[test]
    fn text_joins_sentences_and_splits_at_pauses() {
        let segments = [
            segment(0, 1000, " Hello there."),
            segment(1000, 2000, " How are you?"),
            segment(2500, 2600, "  "),
            segment(5000, 6000, " Fine."),
        ];
        let expected = "Hello there. How are you?\n\nFine.\n";
        assert_eq!(export(&segments, Format::Txt), expected);
        let japanese = [segment(0, 1, "今日は"), segment(1, 2, "晴れです。")];
        assert_eq!(export(&japanese, Format::Txt), "今日は晴れです。\n");
    }

    #[test]
    fn subtitles_have_exact_times_and_safe_text() {
        let segments = [segment(3_661_001, 3_662_500, " a --> <b> & c")];
        assert_eq!(
            export(&segments, Format::Srt),
            "1\n01:01:01,001 --> 01:01:02,500\na -> <b> & c\n\n"
        );
        assert_eq!(
            export(&segments, Format::Vtt),
            "WEBVTT\n\n01:01:01.001 --> 01:01:02.500\na --&gt; &lt;b&gt; &amp; c\n\n"
        );
    }

    #[test]
    fn long_segments_become_several_readable_cues() {
        let cues = split_cue(&segment(1000, 11_000, &"word ".repeat(60)));
        assert!(cues.len() > 1);
        assert_eq!(cues[0].start_ms, 1000);
        assert_eq!(cues[cues.len() - 1].end_ms, 11_000);
        for pair in cues.windows(2) {
            assert_eq!(pair[0].end_ms, pair[1].start_ms);
        }
        for cue in &cues {
            assert!(cue.text.lines().count() <= CUE_LINES);
            assert!(cue.text.lines().all(|l| chars(l) <= LINE_CHARS));
        }
        let words: usize = cues.iter().map(|c| c.text.split_whitespace().count()).sum();
        assert_eq!(words, 60);
    }

    #[test]
    fn text_without_spaces_is_split_between_characters() {
        let cues = split_cue(&segment(0, 1000, &"語".repeat(100)));
        let letters: usize = cues.iter().flat_map(|c| c.text.lines()).map(chars).sum();
        assert_eq!(letters, 100);
        assert_eq!(cues.len(), 2);
    }

    #[test]
    fn nothing_to_export_gives_valid_files() {
        for segments in [vec![], vec![segment(5, 5, " \n ")]] {
            assert_eq!(export(&segments, Format::Txt), "");
            assert_eq!(export(&segments, Format::Srt), "");
            assert_eq!(export(&segments, Format::Vtt), "WEBVTT\n\n");
        }
    }
}
