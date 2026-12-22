//! Guesses the sounds of words that are in no dictionary, letter by letter,
//! with rules learned from the dictionary. Often not perfect, but close
//! enough to be understood.

/// How many letters before and after count, from weak to strong rules.
pub const CONTEXTS: [(usize, usize); 9] = [
    (0, 0),
    (0, 1),
    (1, 1),
    (1, 2),
    (2, 2),
    (2, 3),
    (3, 3),
    (3, 4),
    (4, 4),
];
/// Marks the start and the end of a word.
pub const PAD: char = '_';

/// The name of the rule for letter `i` of a word between two `PAD`s, or `None`
/// if the word is too short for this context to differ from the one before.
pub fn key(padded: &str, i: usize, level: usize) -> Option<String> {
    let cut = |level: usize| {
        let (l, r) = CONTEXTS[level];
        let i = i + 1;
        (i.saturating_sub(l), (i + 1 + r).min(padded.len()))
    };
    let (from, to) = cut(level);
    if level > 0 && cut(level - 1) == (from, to) {
        return None;
    }
    let i = i + 1;
    Some(format!(
        "{}({}){}",
        &padded[from..i],
        &padded[i..=i],
        &padded[i + 1..to]
    ))
}

/// `word` consists of the letters a to z.
pub fn guess<'a>(word: &str, rule: impl Fn(&str) -> Option<&'a str>) -> Option<String> {
    let padded = format!("{PAD}{word}{PAD}");
    let mut sounds = String::new();
    for i in 0..word.len() {
        let strongest = (0..CONTEXTS.len()).rev();
        sounds += strongest
            .filter_map(|level| key(&padded, i, level))
            .find_map(|key| rule(&key))?;
    }
    Some(one_stress(&sounds))
}

/// Letters are guessed one by one, so a word can end up with no main stress or
/// with two.
fn one_stress(sounds: &str) -> String {
    let mut main = false;
    let mut out: String = sounds
        .chars()
        .map(|c| match c {
            'ˈ' if main => 'ˌ',
            'ˈ' => {
                main = true;
                c
            }
            _ => c,
        })
        .collect();
    if !main {
        if let Some(i) = out.find('ˌ') {
            out.replace_range(i..i + 'ˌ'.len_utf8(), "ˈ");
        } else if let Some(i) = out.find(|c| crate::is_vowel(c) && !"əᵊᵻ".contains(c)) {
            out.insert(i, 'ˈ');
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_word_has_one_main_stress() {
        assert_eq!(one_stress("kˈOkˈOɹO"), "kˈOkˌOɹO");
        assert_eq!(one_stress("kˌOkəɹO"), "kˈOkəɹO");
        assert_eq!(one_stress("bəlɪk"), "bəlˈɪk");
        assert_eq!(one_stress("pst"), "pst");
    }

    #[test]
    fn stronger_rules_win() {
        let rule = |key: &str| match key {
            "(c)" => Some("k"),
            "(c)e" => Some("s"),
            "(e)" => Some("ɛ"),
            "(e)_" => Some(""),
            "(a)" => Some("A"),
            _ => None,
        };
        assert_eq!(guess("ace", rule).as_deref(), Some("ˈAs"));
        assert_eq!(guess("ab", rule), None);
    }
}
