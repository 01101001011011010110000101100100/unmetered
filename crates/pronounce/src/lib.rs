//! Turns English text into the sounds that Kokoro speaks. The dictionaries
//! and several rules come from Misaki (Apache-2.0); see `data/README.md`.
//! eSpeak NG, the usual tool for this, is GPL-3.0 and not used.

mod dictionary;
pub mod letters;
mod numbers;
mod tables;
mod text;

use dictionary::{Dictionary, Place, WordKind};
pub use text::write_out;
use text::{Token, read};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Accent {
    American,
    British,
}

/// A piece of the text that is spoken in one go.
#[derive(Clone, Debug, PartialEq)]
pub struct Part {
    /// Only symbols that Kokoro knows, at most `MAX_SOUNDS`.
    pub sounds: String,
    /// The silence after it, beyond the voice's own short one.
    pub pause_ms: u32,
}

#[derive(Debug, PartialEq)]
pub struct Reading {
    /// Empty when the text has nothing to say.
    pub parts: Vec<Part>,
    /// Some of the text is in a script other than Latin and was left out.
    pub skipped: bool,
}

/// Kokoro takes 510 and rushes through very long parts.
const MAX_SOUNDS: usize = 400;
/// Short sentences are spoken together up to here: alone they sound odd.
const GOOD_SOUNDS: usize = 220;
const PARAGRAPH_MS: u32 = 450;

const VOWELS: &str = "AIOQWYaiuæɑɒɔəɛɜɪʊʌᵊᵻ";

pub fn is_vowel(c: char) -> bool {
    VOWELS.contains(c)
}

pub struct Pronouncer {
    accent: Accent,
    dictionary: Dictionary,
}

impl Pronouncer {
    /// Unpacks about 5 MB, so keep it while it is needed.
    pub fn new(accent: Accent) -> Self {
        Self {
            accent,
            dictionary: Dictionary::new(accent),
        }
    }

    pub fn read(&self, text: &str) -> Reading {
        let (tokens, skipped) = read(text, self.accent);
        let mut parts = Vec::new();
        for paragraph in tokens.split(|t| *t == Token::Break) {
            let before = parts.len();
            divide(&self.sentences(paragraph), &mut parts);
            if let Some(last) = parts[before..].last_mut() {
                last.pause_ms = PARAGRAPH_MS;
            }
        }
        if let Some(last) = parts.last_mut() {
            last.pause_ms = 0;
        }
        Reading { parts, skipped }
    }

    /// The sounds of each sentence, with its punctuation.
    fn sentences(&self, tokens: &[Token]) -> Vec<String> {
        let sounds = self.sounds(tokens);
        let mut sentences = vec![String::new()];
        let mut ended = false;
        let mut quoted = false;
        for (token, sounds) in tokens.iter().zip(sounds) {
            let closes = matches!(token, Token::Mark('”' | ')'));
            if ended && !closes {
                sentences.push(String::new());
                ended = false;
            }
            let Some(sentence) = sentences.last_mut() else {
                continue;
            };
            match token {
                Token::Word(_) if sounds.is_empty() => continue,
                Token::Word(_) | Token::Mark('“' | '(' | '—')
                    if !sentence.is_empty() && !sentence.ends_with(['“', '(']) =>
                {
                    sentence.push(' ');
                }
                _ => {}
            }
            // A closing mark without an opening one is an inch or a mistake.
            match token {
                Token::Mark('“') => quoted = true,
                Token::Mark('”') if !std::mem::take(&mut quoted) => continue,
                _ => {}
            }
            *sentence += &sounds;
            ended = matches!(token, Token::Mark('.' | '!' | '?' | '…')) || ended && closes;
        }
        sentences.retain(|s| s.chars().any(is_vowel));
        sentences
    }

    /// The sounds of each token. Goes backwards, as a word such as "the"
    /// depends on the next one.
    fn sounds(&self, tokens: &[Token]) -> Vec<String> {
        let word = |i: usize| match tokens.get(i) {
            Some(Token::Word(word)) => Some(word.as_str()),
            _ => None,
        };
        let mut out = vec![String::new(); tokens.len()];
        // Whether the next word starts with a vowel. `None` before a pause.
        let mut vowel_next = None;
        for (i, token) in tokens.iter().enumerate().rev() {
            match token {
                Token::Word(text) => {
                    let before = i.checked_sub(1).and_then(word);
                    let next = word(i + 1);
                    let place = Place {
                        kind: WordKind::after(before, i.checked_sub(2).and_then(word)),
                        vowel_next,
                        before,
                        next,
                    };
                    let sounds = self.dictionary.say(text, &place);
                    vowel_next = sounds
                        .chars()
                        .find(|c| !matches!(c, 'ˈ' | 'ˌ'))
                        .map(is_vowel)
                        .or(vowel_next);
                    // Kokoro writes these two sounds differently.
                    out[i] = sounds.replace('ɾ', "T").replace('ʔ', "t");
                }
                Token::Mark(mark) => {
                    if !matches!(mark, '“' | '”' | '(' | ')') {
                        vowel_next = None;
                    }
                    out[i] = mark.to_string();
                }
                Token::Break => {}
            }
        }
        out
    }
}

fn length(sounds: &str) -> usize {
    sounds.chars().count()
}

/// Joins short sentences and cuts very long ones.
fn divide(sentences: &[String], parts: &mut Vec<Part>) {
    let mut current = String::new();
    let mut finish = |current: &mut String| {
        if !current.is_empty() {
            parts.push(Part {
                sounds: std::mem::take(current),
                pause_ms: 0,
            });
        }
    };
    for sentence in sentences {
        let mut rest = sentence.as_str();
        if length(&current) + 1 + length(rest) > GOOD_SOUNDS {
            finish(&mut current);
        }
        while length(rest) > MAX_SOUNDS {
            let at = cut(rest);
            finish(&mut rest[..at].trim_end().to_owned());
            rest = rest[at..].trim_start();
        }
        if !current.is_empty() {
            current.push(' ');
        }
        current += rest;
    }
    finish(&mut current);
}

/// The best place to cut a sentence that is too long: the last comma or other
/// pause, else the last space.
fn cut(sentence: &str) -> usize {
    let limit = sentence
        .char_indices()
        .nth(MAX_SOUNDS)
        .map_or(sentence.len(), |(i, _)| i);
    let start = &sentence[..limit];
    let late = |i: &usize| *i > limit / 3;
    let pause = start.rfind(['—', ',', ';', ':']).filter(late);
    let after = |i: usize| i + sentence[i..].chars().next().map_or(0, char::len_utf8);
    pause
        .map(after)
        .or_else(|| start.rfind(' ').filter(|i| *i > 0))
        .unwrap_or(limit)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::LazyLock;

    static US: LazyLock<Pronouncer> = LazyLock::new(|| Pronouncer::new(Accent::American));
    static GB: LazyLock<Pronouncer> = LazyLock::new(|| Pronouncer::new(Accent::British));

    /// The symbols of the model's own vocabulary.
    const KNOWN: &str = ";:,.!?—…\"()“” AIOQSTWYᵊabcdefhijklmnopqrstuvwxyzɑɐɒæβɔɕçɖðʤəɚɛɜɟɡɥɨɪʝɯɰŋɳɲɴøɸθœɹɾɻʁɽʂʃʈʧʊʋʌɣɤχʎʒʔˈˌːʰʲ↓→↗↘ᵻ";

    fn say(text: &str) -> String {
        let parts = US.read(text).parts;
        let sounds: Vec<_> = parts.iter().map(|p| p.sounds.as_str()).collect();
        sounds.join("|")
    }

    #[test]
    fn sentences_become_sounds_with_their_punctuation() {
        assert_eq!(say("Hello, world!"), "həlˈO, wˈɜɹld!");
        assert_eq!(say("The cat sat on a mat."), "ðə kˈæt sˈæt ˌɔn ɐ mˈæt.");
        assert_eq!(say("“Yes” (no)."), "“jˈɛs” (nˈO).");
    }

    #[test]
    fn small_words_depend_on_the_next_one() {
        assert_eq!(say("the apple"), "ði ˈæpᵊl");
        assert_eq!(say("the pear"), "ðə pˈɛɹ");
        assert!(say("to go").starts_with("tə "));
        assert!(say("to eat").starts_with("tʊ "));
        assert!(say("Where to?").ends_with("tu?"));
        assert_eq!(say("Vitamin A"), "vˈITəmən ˈA");
    }

    #[test]
    fn words_with_two_pronunciations_follow_the_sentence() {
        assert!(say("I want to read it").contains("ɹˈid"));
        assert!(say("I have read it").contains("ɹˈɛd"));
        assert!(say("a record").contains("ɹˈɛkəɹd"));
        assert!(say("they will record it").contains("ɹəkˈɔɹd"));
        assert!(say("I used to go").contains("jˈust"));
        assert!(say("I used a pen").contains("jˈuzd"));
    }

    #[test]
    fn unknown_words_endings_and_abbreviations_are_spoken() {
        assert_eq!(say("US"), "jˌuˈɛs");
        assert_eq!(say("tell us"), "tˈɛl ˌʌs");
        assert_eq!(say("GPU"), "ʤˌipˌijˈu");
        assert_eq!(say("NASA"), "nˈæsə");
        assert_eq!(say("GitHub"), "ɡˈɪt hˈʌb");
        assert_eq!(say("app's"), "ˈæps");
        for word in [
            "Kokoro",
            "Frodo's",
            "blorped",
            "unmetered",
            "Xqzt",
            "y'all'd've",
        ] {
            let sounds = say(word);
            assert!(sounds.chars().any(is_vowel), "{word}: {sounds}");
        }
    }

    #[test]
    fn every_symbol_is_known_to_the_model() {
        let texts = [
            "The quick brown fox — jumps; over: the lazy dog… “Really?” (Yes!) 12.5% of $3.50.",
            "Dr. Nguyễn's button, kitten & little bottle; 3:30 p.m., RTX 4050, 20°C, Xqzt, GmbH.",
        ];
        for pronouncer in [&*US, &*GB] {
            for text in texts {
                for part in pronouncer.read(text).parts {
                    let unknown: String = part
                        .sounds
                        .chars()
                        .filter(|c| !KNOWN.contains(*c))
                        .collect();
                    assert_eq!(unknown, "", "in {}", part.sounds);
                }
            }
        }
    }

    #[test]
    fn long_texts_are_divided_without_loss() {
        let sentence = "This is a sentence of a usual length, with one comma. ";
        let endless = "word ".repeat(500);
        let text = format!("{}\n\n{endless}", sentence.repeat(20));
        let parts = US.read(&text).parts;
        assert!(parts.iter().all(|p| length(&p.sounds) <= MAX_SOUNDS));
        let all: Vec<_> = parts.iter().map(|p| p.sounds.as_str()).collect();
        let all = all.join(" ");
        assert_eq!(all.matches("wˈɜɹd").count(), 500);
        assert_eq!(all.matches('.').count(), 20);
        let pauses = parts.iter().filter(|p| p.pause_ms > 0).count();
        assert_eq!(pauses, 1);
        assert_eq!(parts.last().map(|p| p.pause_ms), Some(0));
    }

    #[test]
    fn a_text_without_words_has_no_parts() {
        for text in ["", "  \n ", "🎉 …", "--- ***", "世界"] {
            assert!(US.read(text).parts.is_empty(), "{text}");
        }
        assert!(US.read("世界").skipped);
    }
}
