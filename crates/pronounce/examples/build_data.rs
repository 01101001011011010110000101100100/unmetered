//! Makes `data/us.bin` and `data/gb.bin`. See `data/README.md`.
//!
//! Each file is a packed text with two sorted lists, divided by an empty line:
//! words with their sounds, and rules for unknown words. A rule is a letter
//! with its neighbours, such as `a(t)io`, and the sounds of that letter.

use serde_json::Value;
use std::{
    collections::{BTreeMap, HashMap},
    fs,
    path::Path,
};
use unmetered_pronounce::letters::{CONTEXTS, PAD, key};

/// Longest sound of one letter, such as the "x" in "exam".
const MAX_SOUNDS: usize = 3;
const ROUNDS: usize = 6;

fn main() {
    let folder = std::env::args().nth(1).expect("the folder with the lists");
    for accent in ["us", "gb"] {
        let mut words = read(Path::new(&folder), accent);
        if accent == "gb" {
            let mut added = 0;
            for (word, sounds) in read(Path::new(&folder), "us") {
                let known = words.contains_key(&word) || words.contains_key(&word.to_lowercase());
                if !known && !sounds.contains('|') {
                    words.insert(word, british(&sounds));
                    added += 1;
                }
            }
            println!("{added} words only in the American list");
        }
        let mut samples = samples(&words);
        // Honest figures need words that the rules have not seen.
        let (test, train): (Vec<_>, Vec<_>) = samples
            .drain(..)
            .enumerate()
            .partition(|(i, _)| i % 20 == 0);
        let train: Vec<_> = train.into_iter().map(|(_, s)| s).collect();
        let rules = learn(&train);
        let right = test.iter().filter(|(_, (word, sounds))| {
            unmetered_pronounce::letters::guess(word, |k| rules.get(k).map(String::as_str))
                .is_some_and(|g| plain(&g) == plain(sounds))
        });
        println!(
            "{accent}: {} words, {} rules, {:.0} % of unseen words exactly right",
            words.len(),
            rules.len(),
            100.0 * right.count() as f64 / test.len() as f64
        );
        let lines = |map: &BTreeMap<String, String>| {
            let lines = map.iter().map(|(k, v)| format!("{k}\t{v}\n"));
            lines.collect::<String>()
        };
        let text = format!("{}\n{}", lines(&words), lines(&rules));
        let packed = miniz_oxide::deflate::compress_to_vec(text.as_bytes(), 10);
        println!("{} bytes, packed {}", text.len(), packed.len());
        let file = Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("data/{accent}.bin"));
        fs::write(file, packed).expect("the data folder");
    }
}

fn plain(sounds: &str) -> String {
    sounds.replace(['ˈ', 'ˌ'], "")
}

/// Words with more than one pronunciation become `DEFAULT|VERB=...|NOUN=...`.
fn read(folder: &Path, accent: &str) -> BTreeMap<String, String> {
    let mut words = BTreeMap::new();
    for list in ["silver", "gold"] {
        let text = fs::read_to_string(folder.join(format!("{accent}_{list}.json")));
        let list: HashMap<String, Value> =
            serde_json::from_str(&text.expect("a list")).expect("valid JSON");
        for (word, value) in list {
            let sounds = match value {
                Value::String(sounds) => sounds,
                Value::Object(kinds) => {
                    let text = |v: &Value| v.as_str().unwrap_or_default().to_owned();
                    let mut sounds = text(&kinds["DEFAULT"]);
                    let others: BTreeMap<_, _> =
                        kinds.iter().filter(|(k, _)| *k != "DEFAULT").collect();
                    for (kind, v) in others {
                        sounds += &format!("|{kind}={}", text(v));
                    }
                    sounds
                }
                _ => continue,
            };
            assert!(!word.contains(['\t', '\n']) && !sounds.contains(['\t', '\n']));
            words.insert(word, sounds);
        }
    }
    words
}

/// Roughly how a British speaker says an American entry.
fn british(sounds: &str) -> String {
    let sounds: Vec<char> = sounds.chars().collect();
    let vowel = |i: usize| {
        let next = sounds[i..].iter().find(|c| !matches!(c, 'ˈ' | 'ˌ'));
        next.is_some_and(|c| unmetered_pronounce::is_vowel(*c))
    };
    let mut out = String::new();
    for (i, c) in sounds.iter().enumerate() {
        let before_r = sounds.get(i + 1) == Some(&'ɹ') && !vowel(i + 2);
        match c {
            // Silent unless a vowel follows.
            'ɹ' if !vowel(i + 1) => {}
            'ɑ' if before_r => out += "ɑː",
            'ɑ' => out.push('ɒ'),
            'ɔ' => out += "ɔː",
            'ɜ' => out += "ɜː",
            'u' => out += "uː",
            'i' if i + 1 == sounds.len() => out.push('i'),
            'i' => out += "iː",
            'ɪ' | 'ʊ' if before_r => {
                out.push(*c);
                out.push('ə');
            }
            'ɛ' if before_r => out += "ɛː",
            'O' => out.push('Q'),
            'æ' => out.push('a'),
            'ᵻ' => out.push('ɪ'),
            'ɾ' => out.push('t'),
            'ʔ' => out += "t",
            c => out.push(*c),
        }
    }
    out
}

fn samples(words: &BTreeMap<String, String>) -> Vec<(String, String)> {
    let usable = words.iter().filter(|(word, sounds)| {
        word.len() > 2
            && word.bytes().all(|b| b.is_ascii_alphabetic())
            && word[1..] == word[1..].to_lowercase()
            && !sounds.contains('|')
    });
    let usable = usable.map(|(w, s)| (w.to_lowercase(), s.clone()));
    usable.collect::<BTreeMap<_, _>>().into_iter().collect()
}

/// Finds which sounds belong to which letter, then keeps a rule for each
/// context whose sounds differ from what a shorter context says.
fn learn(samples: &[(String, String)]) -> BTreeMap<String, String> {
    let split: Vec<_> = samples.iter().map(|(w, s)| (w, units(s))).collect();
    let mut costs: HashMap<(u8, String), f64> = HashMap::new();
    let mut aligned = Vec::new();
    for _ in 0..ROUNDS {
        let mut counts: HashMap<(u8, String), f64> = HashMap::new();
        let mut totals = [0.0; 256];
        aligned.clear();
        for (word, units) in &split {
            let Some(parts) = align(word.as_bytes(), units, &costs) else {
                aligned.push(None);
                continue;
            };
            for (letter, part) in word.bytes().zip(&parts) {
                *counts.entry((letter, plain(part))).or_default() += 1.0;
                totals[usize::from(letter)] += 1.0;
            }
            aligned.push(Some(parts));
        }
        costs = counts
            .into_iter()
            .map(|((l, s), n)| ((l, s), -(n / totals[usize::from(l)]).ln()))
            .collect();
    }

    let mut rules = BTreeMap::new();
    for level in 0..CONTEXTS.len() {
        let mut seen: HashMap<String, HashMap<&str, u32>> = HashMap::new();
        for ((word, _), parts) in split.iter().zip(&aligned) {
            let Some(parts) = parts else { continue };
            let padded = format!("{PAD}{word}{PAD}");
            for (i, part) in parts.iter().enumerate() {
                if let Some(key) = key(&padded, i, level) {
                    *seen.entry(key).or_default().entry(part).or_default() += 1;
                }
            }
        }
        let mut new = Vec::new();
        for (key, sounds) in seen {
            let (best, count) = sounds
                .iter()
                .max_by_key(|(s, n)| (**n, std::cmp::Reverse(**s)))
                .expect("at least one");
            if level > 2 && *count < 2 {
                continue;
            }
            let shorter = (0..level).rev().find_map(|l| rules.get(&shorten(&key, l)));
            if shorter.map(String::as_str) != Some(*best) {
                new.push((key, (*best).to_owned()));
            }
        }
        rules.extend(new);
    }
    rules
}

/// The same letter with the neighbours of a shorter context.
fn shorten(key: &str, level: usize) -> String {
    let (left, rest) = key.split_once('(').expect("a key");
    let (letter, right) = rest.split_once(')').expect("a key");
    let (l, r) = CONTEXTS[level];
    format!(
        "{}({letter}){}",
        &left[left.len() - l.min(left.len())..],
        &right[..r.min(right.len())]
    )
}

/// Single sounds, each with the stress mark before it.
fn units(sounds: &str) -> Vec<String> {
    let mut units: Vec<String> = Vec::new();
    let mut stress = String::new();
    for c in sounds.chars() {
        match c {
            'ˈ' | 'ˌ' => stress.push(c),
            'ː' => units.last_mut().expect("a vowel").push(c),
            _ => units.push(std::mem::take(&mut stress) + c.encode_utf8(&mut [0; 4])),
        }
    }
    units
}

/// The cheapest way to give each letter zero to three of the sounds.
fn align(word: &[u8], units: &[String], costs: &HashMap<(u8, String), f64>) -> Option<Vec<String>> {
    const NEVER: f64 = f64::INFINITY;
    let mut best = vec![vec![(NEVER, 0); units.len() + 1]; word.len() + 1];
    best[0][0] = (0.0, 0);
    for (i, &letter) in word.iter().enumerate() {
        for j in 0..=units.len() {
            let before = best[i][j].0;
            if before == NEVER {
                continue;
            }
            for take in 0..=MAX_SOUNDS.min(units.len() - j) {
                let cost = if costs.is_empty() {
                    // The first guess: sounds lie along the word's diagonal.
                    let place = (i as f64 + 0.5) / word.len() as f64
                        - (j as f64 + take as f64 / 2.0) / units.len() as f64;
                    place.abs() * 4.0 + [0.8, 0.0, 1.5, 3.0][take]
                } else {
                    let sounds = plain(&units[j..j + take].concat());
                    costs.get(&(letter, sounds)).copied().unwrap_or(12.0)
                };
                if before + cost < best[i + 1][j + take].0 {
                    best[i + 1][j + take] = (before + cost, take);
                }
            }
        }
    }
    let mut j = units.len();
    if best[word.len()][j].0 == NEVER {
        return None;
    }
    let mut parts = Vec::new();
    for i in (0..word.len()).rev() {
        let take = best[i + 1][j].1;
        parts.push(units[j - take..j].concat());
        j -= take;
    }
    parts.reverse();
    Some(parts)
}
