//! Numbers as words.

use crate::Accent;

const SMALL: [&str; 20] = [
    "zero",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
    "eleven",
    "twelve",
    "thirteen",
    "fourteen",
    "fifteen",
    "sixteen",
    "seventeen",
    "eighteen",
    "nineteen",
];
const TENS: [&str; 10] = [
    "", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety",
];
const THOUSANDS: [(u64, &str); 4] = [
    (1_000_000_000_000, "trillion"),
    (1_000_000_000, "billion"),
    (1_000_000, "million"),
    (1000, "thousand"),
];
/// Longer numbers are read digit by digit.
const MAX_DIGITS: usize = 15;

type Words = Vec<String>;

/// 105 is "one hundred five" in American and "one hundred and five" in British
/// English.
pub fn cardinal(n: u64, accent: Accent) -> Words {
    let mut words = Vec::new();
    let mut rest = n;
    for (size, name) in THOUSANDS {
        if rest >= size {
            words.extend(cardinal(rest / size, accent));
            words.push(name.into());
            rest %= size;
        }
    }
    if rest >= 100 {
        words.push(SMALL[(rest / 100) as usize].into());
        words.push("hundred".into());
        rest %= 100;
    }
    if rest > 0 && accent == Accent::British && !words.is_empty() {
        words.push("and".into());
    }
    if rest >= 20 {
        words.push(TENS[(rest / 10) as usize].into());
        rest %= 10;
    }
    if rest > 0 || words.is_empty() {
        words.push(SMALL[rest as usize].into());
    }
    words
}

/// Digits only, without signs or commas.
pub fn whole(digits: &str, accent: Accent) -> Words {
    match digits.parse() {
        Ok(n) if digits.len() <= MAX_DIGITS && !(digits.len() > 1 && digits.starts_with('0')) => {
            cardinal(n, accent)
        }
        _ => each(digits),
    }
}

pub fn each(digits: &str) -> Words {
    let digits = digits.bytes().filter(u8::is_ascii_digit);
    digits
        .map(|d| SMALL[usize::from(d - b'0')].into())
        .collect()
}

pub fn ordinal(n: u64, accent: Accent) -> Words {
    let mut words = cardinal(n, accent);
    if let Some(last) = words.last_mut() {
        *last = match last.as_str() {
            "one" => "first".into(),
            "two" => "second".into(),
            "three" => "third".into(),
            "five" => "fifth".into(),
            "eight" => "eighth".into(),
            "nine" => "ninth".into(),
            "twelve" => "twelfth".into(),
            tens if tens.ends_with('y') => format!("{}ieth", &tens[..tens.len() - 1]),
            other => format!("{other}th"),
        };
    }
    words
}

/// 1984 is "nineteen eighty-four". Other numbers are read as usual.
pub fn year(n: u64, accent: Accent) -> Words {
    if !(1100..2100).contains(&n) || (2000..2010).contains(&n) {
        return cardinal(n, accent);
    }
    pairs(n, accent)
}

/// How people read model numbers: 550 is "five fifty", 4050 "forty fifty".
pub fn pairs(n: u64, accent: Accent) -> Words {
    if !(100..10_000).contains(&n) || n.is_multiple_of(1000) {
        return cardinal(n, accent);
    }
    let mut words = cardinal(n / 100, accent);
    match n % 100 {
        0 => words.push("hundred".into()),
        rest => {
            if rest < 10 {
                words.push("oh".into());
            }
            words.extend(cardinal(rest, accent));
        }
    }
    words
}

#[cfg(test)]
mod tests {
    use super::*;
    use Accent::{American, British};

    fn say(words: Words) -> String {
        words.join(" ")
    }

    #[test]
    fn whole_numbers() {
        for (digits, words) in [
            ("0", "zero"),
            ("13", "thirteen"),
            ("40", "forty"),
            ("105", "one hundred five"),
            ("1000", "one thousand"),
            ("21345", "twenty one thousand three hundred forty five"),
            ("1000000", "one million"),
            ("007", "zero zero seven"),
            ("99999999999999999999", &["nine"; 20].join(" ")),
        ] {
            assert_eq!(say(whole(digits, American)), words);
        }
        assert_eq!(say(whole("105", British)), "one hundred and five");
        assert_eq!(say(whole("2005", British)), "two thousand and five");
        assert_eq!(say(whole("1100", British)), "one thousand one hundred");
    }

    #[test]
    fn ordinals_and_years() {
        assert_eq!(say(ordinal(1, American)), "first");
        assert_eq!(say(ordinal(12, American)), "twelfth");
        assert_eq!(say(ordinal(20, American)), "twentieth");
        assert_eq!(say(ordinal(23, American)), "twenty third");
        assert_eq!(say(year(1984, American)), "nineteen eighty four");
        assert_eq!(say(year(1905, American)), "nineteen oh five");
        assert_eq!(say(year(1900, American)), "nineteen hundred");
        assert_eq!(say(year(2005, American)), "two thousand five");
        assert_eq!(say(year(2026, American)), "twenty twenty six");
        assert_eq!(say(pairs(7600, American)), "seventy six hundred");
        assert_eq!(say(pairs(4050, American)), "forty fifty");
        assert_eq!(say(pairs(505, American)), "five oh five");
    }
}
