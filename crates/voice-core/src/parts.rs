//! Cuts a text into parts of one or a few sentences. The larger models lose
//! their way in long texts, and progress is shown per part.

use serde::{Deserialize, Serialize};
use std::ops::Range;

/// About 20 seconds of speech.
const LONGEST: usize = 300;
pub const AFTER_PARAGRAPH_MS: u32 = 500;
const AFTER_PART_MS: u32 = 150;

/// One or a few sentences of a text, with what was made from them.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Piece {
    /// Where it is in the text, in bytes.
    pub from: usize,
    pub to: usize,
    /// Silence after it.
    pub pause_ms: u32,
    /// Where it ends in the sound, in samples. `None` until it was made.
    pub end: Option<u64>,
}

impl Piece {
    pub fn range(&self) -> Range<usize> {
        self.from..self.to
    }
}

/// Empty when there is nothing to say.
pub fn split(text: &str) -> Vec<Piece> {
    let mut pieces: Vec<Piece> = Vec::new();
    let mut from = 0;
    for paragraph in text.split_inclusive('\n') {
        let before = pieces.len();
        let mut at = from;
        from += paragraph.len();
        while at < from {
            let rest = &text[at..from];
            let part = &rest[..end(rest)];
            if part.contains(char::is_alphanumeric) {
                let start = at + part.len() - part.trim_start().len();
                pieces.push(Piece {
                    from: start,
                    to: start + part.trim().len(),
                    pause_ms: AFTER_PART_MS,
                    end: None,
                });
            }
            at += part.len();
        }
        if pieces.len() > before
            && let Some(last) = pieces.last_mut()
        {
            last.pause_ms = AFTER_PARAGRAPH_MS;
        }
    }
    if let Some(last) = pieces.last_mut() {
        last.pause_ms = 0;
    }
    pieces
}

/// Where the first part ends: after as many sentences as fit, else after a
/// comma, else between words, else anywhere.
fn end(text: &str) -> usize {
    let (mut sentence, mut clause, mut word) = (None, None, None);
    let mut length = 0;
    let mut chars = text.char_indices().peekable();
    while let Some((at, c)) = chars.next() {
        length += weight(c);
        if length > LONGEST {
            return sentence.or(clause).or(word).unwrap_or(at);
        }
        let after = at + c.len_utf8();
        let next = chars.peek().map(|(_, c)| *c);
        let spaced = next.is_none_or(|c| c.is_whitespace() || is_closing(c));
        match c {
            '。' | '！' | '？' => sentence = Some(after),
            '.' if spaced && is_shortened(&text[..at]) => {}
            '.' | '!' | '?' | '…' | '؟' | '।' if spaced => sentence = Some(after),
            '、' | '，' | '；' => clause = Some(after),
            ',' | ';' | ':' | '،' if spaced => clause = Some(after),
            // Belongs to the sentence before it.
            c if is_closing(c) && sentence == Some(at) => sentence = Some(after),
            c if c.is_whitespace() => word = Some(after),
            _ => {}
        }
    }
    text.len()
}

/// Whether the dot after this belongs to a short form or an initial, as in
/// "St. James" and "J. Austen", and does not end a sentence.
fn is_shortened(before: &str) -> bool {
    let word = before.rsplit(|c: char| !c.is_alphanumeric()).next();
    let word = word.unwrap_or_default();
    let mut chars = word.chars();
    match (chars.next(), chars.next()) {
        (Some(c), None) => c.is_uppercase() && c != 'I',
        _ => [
            "Mr", "Mrs", "Ms", "Dr", "St", "Prof", "Rev", "Hon", "Capt", "Col", "Gen", "Lt", "Sgt",
            "Mt", "vs",
        ]
        .contains(&word),
    }
}

fn is_closing(c: char) -> bool {
    matches!(
        c,
        '"' | '\'' | '”' | '’' | '»' | ')' | ']' | '」' | '』' | '）'
    )
}

/// A Chinese, Japanese or Korean character takes as long as a short word.
fn weight(c: char) -> usize {
    if c >= '\u{2e80}' { 3 } else { 1 }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texts(text: &str) -> Vec<String> {
        split(text).iter().map(|p| text[p.range()].into()).collect()
    }

    #[test]
    fn short_texts_stay_whole_and_paragraphs_are_kept_apart() {
        let text = "Hello there. How are you?\r\n\n…\n  Fine, thanks.\n";
        let pieces = split(text);
        let found = pieces.iter().map(|p| (&text[p.range()], p.pause_ms));
        let found: Vec<_> = found.collect();
        assert_eq!(
            found,
            [
                ("Hello there. How are you?", AFTER_PARAGRAPH_MS),
                ("Fine, thanks.", 0)
            ]
        );
        assert!(split(" \n … !\n").is_empty());
    }

    #[test]
    fn long_texts_are_cut_after_sentences() {
        let sentence = "He paid 3.50 for it and said \"it was fine.\" ";
        let parts = texts(&sentence.repeat(30));
        assert!(parts.len() > 3);
        for part in &parts {
            assert!(part.chars().count() <= LONGEST && part.ends_with("fine.\""));
        }
        assert_eq!(parts.join(" "), sentence.repeat(30).trim());
        let chinese = "今天天气很好。".repeat(60);
        let parts = texts(&chinese);
        assert!(parts.len() > 3 && parts.iter().all(|p| p.ends_with('。')));
        assert_eq!(parts.concat(), chinese);
    }

    #[test]
    fn short_forms_do_not_end_a_part() {
        let text = format!(
            "{} So do I. Then his talk at St. James's had made Mr. J. Bennet very proud.",
            "word ".repeat(47)
        );
        let parts = texts(&text);
        assert!(parts[0].ends_with("So do I."), "{parts:?}");
        assert_eq!(parts.len(), 2);
    }

    #[test]
    fn texts_without_sentences_lose_nothing() {
        for text in ["word ".repeat(200), "a".repeat(1000), "漢".repeat(500)] {
            let parts = texts(&text);
            assert!(parts.len() > 2);
            let together: String = parts.concat().split_whitespace().collect();
            assert_eq!(together, text.split_whitespace().collect::<String>());
        }
        assert!(texts(&"one, two three ".repeat(40))[0].ends_with(','));
    }
}
