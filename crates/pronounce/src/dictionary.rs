//! Finds the sounds of one word: in the dictionary, from a known word with an
//! ending, from its parts, letter by letter, or by guessing.

use crate::{Accent, is_vowel, letters};

static AMERICAN: &[u8] = include_bytes!("../data/us.bin");
static BRITISH: &[u8] = include_bytes!("../data/gb.bin");

/// Where a word stands in its sentence.
pub struct Place<'a> {
    pub kind: WordKind,
    /// Whether the next word starts with a vowel. `None` before a pause.
    pub vowel_next: Option<bool>,
    pub before: Option<&'a str>,
    pub next: Option<&'a str>,
}

/// What a word most likely is. Good enough for "record" and "read" in most
/// sentences, without a language model.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum WordKind {
    Verb,
    /// "have read", "was read"
    Past,
    Noun,
    Unknown,
}

impl WordKind {
    pub fn after(before: Option<&str>, earlier: Option<&str>) -> Self {
        let lower = |w: Option<&str>| w.unwrap_or_default().to_lowercase();
        match lower(before).as_str() {
            "to" | "will" | "would" | "can" | "could" | "shall" | "should" | "may" | "might"
            | "must" | "don't" | "doesn't" | "didn't" | "can't" | "cannot" | "couldn't"
            | "won't" | "wouldn't" | "shouldn't" | "let's" | "please" | "i" | "you" | "we"
            | "they" | "who" | "i'll" | "you'll" | "we'll" | "they'll" | "he'll" | "she'll"
            | "it'll" => Self::Verb,
            "have" | "has" | "had" | "having" | "was" | "were" | "been" | "i've" | "you've"
            | "we've" | "they've" | "he" | "she" => Self::Past,
            "the" | "a" | "an" | "my" | "your" | "his" | "her" | "its" | "our" | "their"
            | "this" | "that" | "these" | "those" | "each" | "every" | "some" | "any" | "no"
            | "of" | "in" | "on" | "with" | "for" | "from" | "by" | "at" => Self::Noun,
            // "will never record", "have already read"
            "not" | "never" | "always" | "also" | "just" | "already" | "only" | "ever"
            | "really" | "often" => match earlier {
                Some(_) => Self::after(earlier, None),
                None => Self::Unknown,
            },
            _ => Self::Unknown,
        }
    }
}

pub struct Dictionary {
    accent: Accent,
    text: String,
    /// Where each line starts. Both lists are sorted.
    words: Vec<u32>,
    rules: Vec<u32>,
}

impl Dictionary {
    pub fn new(accent: Accent) -> Self {
        let packed = match accent {
            Accent::American => AMERICAN,
            Accent::British => BRITISH,
        };
        // Part of this program, so it cannot be damaged on its own.
        let text = miniz_oxide::inflate::decompress_to_vec(packed)
            .ok()
            .and_then(|bytes| String::from_utf8(bytes).ok())
            .unwrap_or_default();
        let divide = text.find("\n\n").map_or(text.len(), |i| i + 1);
        let starts = |from: usize, to: usize| {
            let lines = text[from..to].split_inclusive('\n');
            let mut at = from as u32;
            lines
                .map(|line| {
                    let start = at;
                    at += line.len() as u32;
                    start
                })
                .collect()
        };
        let words = starts(0, divide);
        let rules = starts((divide + 1).min(text.len()), text.len());
        Self {
            accent,
            text,
            words,
            rules,
        }
    }

    fn find(&self, list: &[u32], key: &str) -> Option<&str> {
        let line = |start: u32| {
            let line = self.text[start as usize..].split('\n').next()?;
            line.split_once('\t')
        };
        let i = list
            .binary_search_by(|start| line(*start).map_or("", |(k, _)| k).cmp(key))
            .ok()?;
        line(list[i]).map(|(_, value)| value)
    }

    /// Never empty for a word with a letter in it.
    pub fn say(&self, word: &str, place: &Place) -> String {
        if let Some(sounds) = self.small(word, place) {
            return sounds;
        }
        self.known(word, place)
            .map(|sounds| stress_capitals(word, sounds))
            .or_else(|| self.divided(word, place))
            .unwrap_or_else(|| self.unknown(word))
    }

    /// Words that nearly vanish inside a sentence.
    fn small(&self, word: &str, place: &Place) -> Option<String> {
        let next = place.next.unwrap_or_default();
        Some(
            match (word, place.vowel_next) {
                // Not the letter: "A cat", but "Vitamin A" and "A B C".
                ("a", Some(_)) => "ɐ",
                ("A", Some(_))
                    if place.before.is_none() && next.starts_with(char::is_lowercase) =>
                {
                    "ɐ"
                }
                ("a" | "A", _) => "ˈA",
                ("an" | "An", _) => "ɐn",
                ("am", Some(_)) => "ɐm",
                ("I", _) => "ˌI",
                ("to" | "To", Some(false)) => "tə",
                ("to" | "To", Some(true)) => "tʊ",
                ("in" | "In", Some(_)) => "ɪn",
                ("in" | "In", None) => "ˈɪn",
                ("the" | "The" | "THE", Some(true)) => "ði",
                ("the" | "The" | "THE", _) => "ðə",
                ("used" | "Used", _) if next == "to" => match self.accent {
                    Accent::American => "jˈust",
                    Accent::British => "jˈuːst",
                },
                _ => return None,
            }
            .into(),
        )
    }

    /// Looks for the word itself, then for it with an ending taken off.
    fn known(&self, word: &str, place: &Place) -> Option<String> {
        if let Some(sounds) = self.entry(word, place) {
            return Some(sounds);
        }
        let lower = word.to_lowercase();
        let stem = |cut: usize, add: &str| {
            let stem = lower.get(..lower.len().checked_sub(cut)?)?;
            (stem.len() > 1 || cut == 2).then(|| self.entry(&format!("{stem}{add}"), place))?
        };
        if let Some(stem) = word.strip_suffix("'s").or_else(|| word.strip_suffix("'S")) {
            return self.known(stem, place).map(|s| self.with_s(s));
        }
        for (ending, sounds) in [("'ll", "əl"), ("'ve", "əv"), ("'re", "əɹ"), ("'d", "d")] {
            if let Some(stem) = lower.strip_suffix(ending) {
                let sounds = match (self.accent, ending) {
                    (Accent::British, "'re") => "ə",
                    _ => sounds,
                };
                return self.known(stem, place).map(|s| s + sounds);
            }
        }
        if lower.ends_with("ies")
            && lower.len() > 4
            && let Some(sounds) = stem(3, "y")
        {
            return Some(self.with_s(sounds));
        }
        if lower.ends_with('s') && !lower.ends_with("ss") {
            let es = || stem(2, "").filter(|_| lower.ends_with("es"));
            if let Some(sounds) = stem(1, "").or_else(es) {
                return Some(self.with_s(sounds));
            }
        }
        if lower.ends_with("ed")
            && lower.len() > 3
            && let Some(sounds) = stem(1, "").or_else(|| stem(2, "")).or_else(|| {
                doubled(&lower[..lower.len() - 2])
                    .then(|| stem(3, ""))
                    .flatten()
            })
        {
            return Some(self.with_ed(sounds));
        }
        if lower.ends_with("ing")
            && lower.len() > 4
            && let Some(sounds) = stem(3, "").or_else(|| stem(3, "e")).or_else(|| {
                doubled(&lower[..lower.len() - 3])
                    .then(|| stem(4, ""))
                    .flatten()
            })
        {
            return Some(self.with_ing(sounds));
        }
        None
    }

    /// The dictionary's own entry, in the form that fits the sentence.
    fn entry(&self, word: &str, place: &Place) -> Option<String> {
        let found = self.find(&self.words, word).or_else(|| {
            let lower = word.to_lowercase();
            let mut chars = lower.chars();
            let capital: String = chars.next()?.to_uppercase().chain(chars).collect();
            self.find(&self.words, &lower)
                .or_else(|| self.find(&self.words, &capital))
        })?;
        let mut forms = found.split('|');
        let default = forms.next()?;
        let forms: Vec<(&str, &str)> = forms.filter_map(|f| f.split_once('=')).collect();
        let form = |name: &str| forms.iter().find(|(n, _)| *n == name).map(|(_, s)| *s);
        // "US" and "IT" are spelled out, unless a whole text is in capitals.
        if form("NOUN") == Some("") {
            let shouted = |w: Option<&str>| {
                w.is_some_and(|w| w.len() > 1 && w.bytes().all(|b| b.is_ascii_uppercase()))
            };
            if !shouted(place.before) && !shouted(place.next) {
                return self.spelled(word);
            }
        }
        let pause = form("None").filter(|_| place.vowel_next.is_none());
        let fitting = pause.or_else(|| match place.kind {
            WordKind::Verb => form("VERB"),
            WordKind::Past => form("VBN").or_else(|| form("VERB")),
            WordKind::Noun => form("NOUN"),
            WordKind::Unknown => None,
        });
        let sounds = fitting.filter(|s| !s.is_empty()).unwrap_or(default);
        (!sounds.is_empty()).then(|| sounds.to_owned())
    }

    /// "GitHub" and "smartwatch" from their two words.
    fn divided(&self, word: &str, place: &Place) -> Option<String> {
        let inside: Vec<usize> = (1..word.len())
            .filter(|i| {
                let (a, b) = (word.as_bytes()[i - 1], word.as_bytes()[*i]);
                a.is_ascii_lowercase() && b.is_ascii_uppercase()
            })
            .collect();
        if let Some(&at) = inside.first() {
            let (a, b) = word.split_at(at);
            return Some(format!("{} {}", self.say(a, place), self.say(b, place)));
        }
        const SHORTEST: usize = 3;
        let lower = word.to_lowercase();
        if lower.len() < 2 * SHORTEST + 1 || !lower.bytes().all(|b| b.is_ascii_lowercase()) {
            return None;
        }
        // The most even split: "data|base" and not "dat|abase".
        let mut splits: Vec<usize> = (SHORTEST..=lower.len() - SHORTEST).collect();
        splits.sort_by_key(|at| at.abs_diff(lower.len() - at));
        splits.into_iter().find_map(|at| {
            let a = self.entry(&lower[..at], place)?;
            let b = self.known(&lower[at..], place)?;
            Some(a + &b.replace('ˈ', "ˌ"))
        })
    }

    fn unknown(&self, word: &str) -> String {
        let letters: String = word.chars().filter(char::is_ascii_alphabetic).collect();
        let lower = letters.to_lowercase();
        let capitals = letters.bytes().all(|b| b.is_ascii_uppercase());
        // "GPU", "CEOs" and "xml", which nobody could say as a word.
        let no_vowel = !lower.contains(['a', 'e', 'i', 'o', 'u', 'y']);
        const LONGEST_NAME: usize = 5;
        if capitals && letters.len() <= LONGEST_NAME || no_vowel {
            return self.spelled(&letters).unwrap_or_default();
        }
        if let Some(stem) = letters.strip_suffix('s')
            && stem.len() > 1
            && stem.bytes().all(|b| b.is_ascii_uppercase())
        {
            return self
                .spelled(stem)
                .map(|s| self.with_s(s))
                .unwrap_or_default();
        }
        letters::guess(&lower, |key| self.find(&self.rules, key))
            .filter(|sounds| sounds.chars().any(is_vowel))
            .or_else(|| self.spelled(&letters))
            .unwrap_or_default()
    }

    /// The names of the letters, with the stress on the last one.
    fn spelled(&self, word: &str) -> Option<String> {
        let names: Option<Vec<&str>> = word
            .chars()
            .filter(char::is_ascii_alphabetic)
            .map(|c| self.find(&self.words, c.to_uppercase().to_string().as_str()))
            .collect();
        let mut names: Vec<String> = names?
            .iter()
            .map(|name| name.split('|').next().unwrap_or_default().replace('ˈ', "ˌ"))
            .collect();
        if let Some(last) = names.last_mut() {
            *last = last.replace('ˌ', "ˈ");
        }
        Some(names.concat()).filter(|s| !s.is_empty())
    }

    fn weak(&self) -> char {
        match self.accent {
            Accent::American => 'ᵻ',
            Accent::British => 'ɪ',
        }
    }

    fn with_s(&self, mut sounds: String) -> String {
        match sounds.chars().last() {
            Some('p' | 't' | 'k' | 'f' | 'θ' | 'ʔ') => sounds.push('s'),
            Some('s' | 'z' | 'ʃ' | 'ʒ' | 'ʧ' | 'ʤ') => sounds.extend([self.weak(), 'z']),
            _ => sounds.push('z'),
        }
        sounds
    }

    fn with_ed(&self, mut sounds: String) -> String {
        match sounds.chars().last() {
            Some('p' | 'k' | 'f' | 'θ' | 'ʃ' | 's' | 'ʧ') => sounds.push('t'),
            Some('d') => sounds.extend([self.weak(), 'd']),
            Some('t') => {
                self.soften(&mut sounds);
                sounds.extend([self.weak(), 'd']);
            }
            _ => sounds.push('d'),
        }
        sounds
    }

    fn with_ing(&self, mut sounds: String) -> String {
        self.soften(&mut sounds);
        sounds + "ɪŋ"
    }

    /// Americans say the "t" in "waiting" like a quick "d".
    fn soften(&self, sounds: &mut String) {
        let mut last = sounds.chars().rev();
        if self.accent == Accent::American
            && last.next() == Some('t')
            && last.next().is_some_and(|c| c == 'ɹ' || is_vowel(c))
        {
            sounds.pop();
            sounds.push('ɾ');
        }
    }
}

/// "stopp" in "stopped"
fn doubled(stem: &str) -> bool {
    let mut last = stem.bytes().rev();
    matches!((last.next(), last.next()), (Some(a), Some(b)) if a == b)
}

/// Names and words in capitals carry at least some stress.
fn stress_capitals(word: &str, sounds: String) -> String {
    if sounds.contains(['ˈ', 'ˌ']) || !word.starts_with(|c: char| c.is_ascii_uppercase()) {
        return sounds;
    }
    let mark = match word.bytes().all(|b| b.is_ascii_uppercase()) && word.len() > 1 {
        true => 'ˈ',
        false => 'ˌ',
    };
    match sounds.find(is_vowel) {
        Some(i) => format!("{}{mark}{}", &sounds[..i], &sounds[i..]),
        None => sounds,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PLACE: Place = Place {
        kind: WordKind::Unknown,
        vowel_next: Some(false),
        before: None,
        next: None,
    };

    #[test]
    fn both_dictionaries_can_be_read() {
        for (accent, words) in [(Accent::American, 183_561), (Accent::British, 216_257)] {
            let dictionary = Dictionary::new(accent);
            assert_eq!(dictionary.words.len(), words);
            assert!(dictionary.rules.len() > 30_000);
            assert_eq!(
                dictionary
                    .find(&dictionary.words, "cat")
                    .map(|s| s.len() > 2),
                Some(true)
            );
            assert_eq!(dictionary.find(&dictionary.words, "qqqq"), None);
        }
    }

    #[test]
    fn endings_sound_right() {
        let us = Dictionary::new(Accent::American);
        let gb = Dictionary::new(Accent::British);
        assert_eq!(us.with_s("kˈæt".into()), "kˈæts");
        assert_eq!(us.with_s("bˈʌs".into()), "bˈʌsᵻz");
        assert_eq!(gb.with_s("bˈʌs".into()), "bˈʌsɪz");
        assert_eq!(us.with_ed("wˈAt".into()), "wˈAɾᵻd");
        assert_eq!(gb.with_ed("wˈAt".into()), "wˈAtɪd");
        assert_eq!(us.with_ed("stˈɑp".into()), "stˈɑpt");
        assert_eq!(us.with_ing("wˈAt".into()), "wˈAɾɪŋ");
    }

    #[test]
    fn capitals_in_a_shouted_text_are_words() {
        let us = Dictionary::new(Accent::American);
        let shouted = Place {
            before: Some("TELL"),
            ..PLACE
        };
        assert_eq!(us.say("US", &shouted), "ˌʌs");
        assert_eq!(us.say("US", &PLACE), "jˌuˈɛs");
    }

    #[test]
    fn compounds_are_split_evenly() {
        let us = Dictionary::new(Accent::American);
        let sounds = us.say("voicebox", &PLACE);
        assert_eq!(sounds, "vˈYsbˌɑks");
    }
}
