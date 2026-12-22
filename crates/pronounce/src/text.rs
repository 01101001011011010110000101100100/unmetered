//! Splits a text into the words to say, with numbers, dates, prices, units and
//! symbols written out, and the punctuation that shapes how it sounds.

use crate::{
    Accent,
    numbers::{cardinal, each, ordinal, pairs, whole, year},
    tables::{FRACTIONS, MONEY, MONTHS, SHORT, SITES, SIZES, SYMBOLS, UNITS, unaccented},
};

#[derive(Clone, Debug, PartialEq)]
pub enum Token {
    /// As written, so capitals can still decide how it sounds.
    Word(String),
    /// One of `. , ; : ! ? — … ( ) “ ”`.
    Mark(char),
    /// The end of a paragraph, heading or list item.
    Break,
}

const OPENING: [char; 10] = ['"', '“', '(', '[', '{', '\'', '*', '_', '~', '<'];
const CLOSING: [char; 17] = [
    '"', '”', ')', ']', '}', '\'', '*', '_', '~', '>', '.', ',', ';', ':', '!', '?', '…',
];

/// Also says whether something was left out because it is not written in Latin
/// letters. Emoji and decoration are left out silently.
pub fn read(text: &str, accent: Accent) -> (Vec<Token>, bool) {
    let mut skipped = false;
    let mut clean = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '\u{2018}' | '\u{2019}' | '\u{2bc}' | '`' | '´' => clean.push('\''),
            '\u{201e}' | '«' => clean.push('“'),
            '»' => clean.push('”'),
            '\u{2010}' | '\u{2011}' | '\u{2212}' => clean.push('-'),
            '―' => clean.push('—'),
            '\u{a0}' | '\u{202f}' | '\u{2009}' => clean.push(' '),
            '\u{ad}' | '\u{200b}'..='\u{200f}' | '\u{feff}' | '\u{fe0f}' | '\r' => {}
            _ if c.is_ascii() => clean.push(c),
            _ => match unaccented(c) {
                Some(letters) => clean += letters,
                None => {
                    skipped |= c.is_alphabetic();
                    clean.push(c);
                }
            },
        }
    }
    let mut reader = Reader {
        accent,
        tokens: Vec::new(),
    };
    let lines: Vec<&str> = clean.split('\n').map(str::trim).collect();
    for (i, line) in lines.iter().enumerate() {
        reader.line(line);
        if ends_here(line, lines.get(i + 1).copied().unwrap_or_default()) {
            reader.stop();
        }
    }
    (reader.tokens, skipped)
}

/// The same text with its numbers, dates, prices and times as English words.
/// Everything without a digit stays as it is.
pub fn write_out(text: &str, accent: Accent) -> String {
    let mut out = String::with_capacity(text.len());
    for line in text.split_inclusive('\n') {
        // With the space after each word, so that it can be kept.
        let words: Vec<&str> = line.split_inclusive(char::is_whitespace).collect();
        let bare: Vec<&str> = words.iter().map(|w| w.trim_end()).collect();
        let mut before = "";
        let mut i = 0;
        while i < words.len() {
            if !bare[i].bytes().any(|b| b.is_ascii_digit()) || is_link(bare[i]) {
                out += words[i];
                // Punctuation in between separates it from a number.
                before = bare[i];
                i += 1;
                continue;
            }
            let rest: Vec<&str> = bare[i..]
                .iter()
                .copied()
                .filter(|w| !w.is_empty())
                .collect();
            let context = Token::Word(before.into());
            let mut reader = Reader {
                accent,
                tokens: vec![context.clone()],
            };
            let number = rest[0].trim_end_matches(CLOSING);
            let mut used = match day(number) {
                // "December 19"
                Some(day) if month_or_short(before) && !before.ends_with([',', ';', ':']) => {
                    reader.all(ordinal(day, accent));
                    reader.closing(&rest[0][number.len()..]);
                    1
                }
                _ => reader.item(&rest),
            };
            // "19 December"
            if let Some(next) = rest.get(used)
                && reader.number_before()
                && month_or_short(next)
            {
                used += reader.item(&rest[used..]);
            }
            let mut tokens = reader.tokens.as_slice();
            if tokens.first() == Some(&context) {
                tokens = &tokens[1..];
            } else {
                // "the 19 December": it says "the" again.
                out.truncate(out.trim_end().len() - before.len());
            }
            write_tokens(tokens, &mut out);
            before = "";
            // The space after the last word that was used.
            while used > 0 && i < words.len() {
                used -= usize::from(!bare[i].is_empty());
                i += 1;
            }
            out += &words[i - 1][bare[i - 1].len()..];
        }
    }
    out
}

fn is_link(word: &str) -> bool {
    word.contains("://") || word.starts_with("www.") || is_address(word)
}

fn month_or_short(word: &str) -> bool {
    let word = word.trim_end_matches(CLOSING);
    full_month(word).or_else(|| month(word)).is_some()
}

fn write_tokens(tokens: &[Token], out: &mut String) {
    let mut space = false;
    for token in tokens {
        match token {
            Token::Word(word) => {
                if space {
                    out.push(' ');
                }
                *out += word;
                space = true;
            }
            Token::Mark(mark @ ('“' | '(')) => {
                if space {
                    out.push(' ');
                }
                out.push(*mark);
                space = false;
            }
            Token::Mark(mark) => {
                if *mark == '—' {
                    out.push(' ');
                }
                out.push(*mark);
                space = true;
            }
            Token::Break => {}
        }
    }
}

/// Whether a line is a heading, a list item or the end of a paragraph, and not
/// a sentence that goes on in the next line.
fn ends_here(line: &str, next: &str) -> bool {
    const SHORT_LINE: usize = 60;
    next.is_empty()
        || next.starts_with(['-', '*', '•', '#'])
        || line.starts_with('#')
        || line.len() < SHORT_LINE
            && next.starts_with(|c: char| c.is_uppercase() || c.is_ascii_digit())
            && !line.ends_with(',')
}

struct Reader {
    accent: Accent,
    tokens: Vec<Token>,
}

impl Reader {
    fn say(&mut self, words: &str) {
        let words = words.split(' ').filter(|w| !w.is_empty());
        self.tokens.extend(words.map(|w| Token::Word(w.into())));
    }

    fn all(&mut self, words: Vec<String>) {
        self.tokens.extend(words.into_iter().map(Token::Word));
    }

    fn mark(&mut self, mark: char) {
        let follows = matches!(
            self.tokens.last(),
            Some(Token::Word(_) | Token::Mark('”' | ')'))
        );
        match mark {
            '“' | '(' => self.tokens.push(Token::Mark(mark)),
            // Also after a full stop.
            '”' | ')' if matches!(self.tokens.last(), Some(Token::Mark(_))) => {
                self.tokens.push(Token::Mark(mark));
            }
            // "?!" sounds like "?", and nothing before it needs no pause.
            _ if follows => self.tokens.push(Token::Mark(mark)),
            _ => {}
        }
    }

    fn stop(&mut self) {
        if !matches!(self.tokens.last(), None | Some(Token::Break)) {
            self.tokens.push(Token::Break);
        }
    }

    fn last_word(&self) -> Option<&str> {
        match self.tokens.last() {
            Some(Token::Word(word)) => Some(word),
            _ => None,
        }
    }

    fn line(&mut self, line: &str) {
        // Markdown headings, lists and quotes, and lines that only decorate.
        let line = line.trim_start_matches(['#', '>', '*', '•', '·', '|', ' ']);
        let line = line.strip_prefix("- ").unwrap_or(line);
        if line.chars().all(|c| matches!(c, '-' | '=' | '_' | ' ')) {
            return;
        }
        let spaced = line
            .replace("...", "…")
            .replace("--", "—")
            .replace('—', " — ")
            .replace('…', "… ");
        let words: Vec<&str> = spaced.split_whitespace().collect();
        let mut i = 0;
        while i < words.len() {
            i += self.item(&words[i..]);
        }
    }

    /// Reads the first of the rest of a line. Returns how many it used.
    fn item(&mut self, rest: &[&str]) -> usize {
        let raw = rest[0];
        if let Some((_, words)) = SYMBOLS.iter().find(|(symbol, _)| *symbol == raw) {
            self.say(words);
            return 1;
        }
        if matches!(raw, "—" | "–" | "-" | "/" | "|") {
            self.mark('—');
            return 1;
        }
        if raw.chars().all(|c| CLOSING.contains(&c)) {
            self.closing(raw);
            return 1;
        }
        let core = raw.trim_start_matches(OPENING);
        for c in raw[..raw.len() - core.len()].chars() {
            match c {
                '"' | '“' => self.mark('“'),
                '(' | '[' | '{' => self.mark('('),
                _ => {}
            }
        }
        let next = rest.get(1).copied();
        // "~5" is "about five".
        if raw.starts_with('~') && core.starts_with(|c: char| c.is_ascii_digit()) {
            self.say("about");
        }
        if let Some(used) = self.short(core, next) {
            return used;
        }
        let word = core.trim_end_matches(CLOSING);
        let mut tail = &core[word.len()..];
        // The last full stop of "a.m." ends the sentence only at the end.
        if is_initials(word) && next.is_some() {
            tail = tail.strip_prefix('.').unwrap_or(tail);
        }
        if word.is_empty() {
            self.closing(tail);
            return 1;
        }
        // What comes next matters only if no punctuation is between.
        let used = self.core(word, next.filter(|_| tail.is_empty()));
        if used > 1 {
            // The second word brings its own punctuation.
            let last = rest[used - 1];
            tail = &last[last.trim_end_matches(CLOSING).len()..];
        }
        self.closing(tail);
        used
    }

    fn closing(&mut self, marks: &str) {
        for c in marks.chars() {
            match c {
                '"' | '”' | '“' => self.mark('”'),
                ')' | ']' | '}' => self.mark(')'),
                '.' | ',' | ';' | ':' | '!' | '?' | '…' => self.mark(c),
                _ => {}
            }
        }
    }

    /// Abbreviations whose full stop is part of them.
    fn short(&mut self, core: &str, next: Option<&str>) -> Option<usize> {
        let word = core.trim_end_matches([',', ')', ';', ':']);
        let capital = |w: &str| w.starts_with(char::is_uppercase);
        if let Some((_, words)) = SHORT.iter().find(|(short, _)| *short == word) {
            self.say(words);
        } else if word == "No." && next.is_some_and(starts_with_digit) {
            self.say("number");
        } else if word == "St." {
            let saint = next.is_some_and(capital) && !self.last_word().is_some_and(capital);
            self.say(if saint { "Saint" } else { "Street" });
        } else {
            let month = word.strip_suffix('.').and_then(month)?;
            let day = self.day_before();
            self.month(day, MONTHS[month]);
            return Some(self.after_month(next));
        }
        self.closing(&core[word.len()..]);
        Some(1)
    }

    /// A word without the punctuation around it. Returns how many it used.
    fn core(&mut self, core: &str, next: Option<&str>) -> usize {
        if core.contains("://") || core.starts_with("www.") || is_address(core) {
            self.address(core);
            return 1;
        }
        // "Mar" and "Jun" are months only next to a day.
        let near_day = self.number_before() || next.is_some_and(|n| day(n).is_some());
        if let Some(i) = full_month(core).or_else(|| month(core).filter(|_| near_day)) {
            let day = self.day_before();
            self.month(day, MONTHS[i]);
            return self.after_month(next);
        }
        if let Some(used) = self.number(core, next) {
            return used;
        }
        if is_initials(core) {
            self.say(&core.to_uppercase().replace('.', " "));
            return 1;
        }
        self.parts(core);
        1
    }

    /// `plain` leaves a day as digits when a month follows.
    fn number_before(&self) -> bool {
        self.last_word().is_some_and(starts_with_digit)
    }

    fn day_before(&mut self) -> Option<u64> {
        if !self.number_before() {
            return None;
        }
        let Some(Token::Word(day)) = self.tokens.pop() else {
            return None;
        };
        // "the" is said again by `month`.
        if self
            .last_word()
            .is_some_and(|w| w.eq_ignore_ascii_case("the"))
        {
            self.tokens.pop();
        }
        day.parse().ok()
    }

    fn month(&mut self, day: Option<u64>, month: &str) {
        if let Some(day) = day {
            self.say("the");
            self.all(ordinal(day, self.accent));
            self.say("of");
        }
        self.say(month);
    }

    /// The day after a month, as in "December 19, 2026".
    fn after_month(&mut self, next: Option<&str>) -> usize {
        let Some(day) = next.and_then(day) else {
            return 1;
        };
        self.all(ordinal(day, self.accent));
        2
    }

    /// Everything that starts with a digit, a sign or a currency.
    fn number(&mut self, core: &str, next: Option<&str>) -> Option<usize> {
        if let Some(tag) = core.strip_prefix('#').filter(|t| !t.is_empty()) {
            if starts_with_digit(tag) {
                self.say("number");
                return self.number(tag, next);
            }
            self.parts(tag);
            return Some(1);
        }
        if let Some((_, words)) = FRACTIONS.iter().find(|(f, _)| core == *f) {
            self.say(words);
            return Some(1);
        }
        let (minus, rest) = match core.strip_prefix('-') {
            Some(rest) => (true, rest),
            None => (false, core.strip_prefix('+').unwrap_or(core)),
        };
        let money = MONEY.iter().find(|m| rest.starts_with(m.sign));
        let rest = money.map_or(rest, |m| &rest[m.sign.len_utf8()..]);
        let end = rest
            .find(|c: char| !c.is_ascii_digit() && c != ',' && c != '.')
            .unwrap_or(rest.len());
        let digits = rest[..end].trim_end_matches([',', '.']);
        let after = &rest[digits.len()..];
        if !starts_with_digit(digits.trim_start_matches('.')) {
            return None;
        }
        if money.is_none() && !minus && (self.date(core) || self.time(core, next)) {
            return Some(1);
        }
        if minus {
            self.say("minus");
        }
        if digits.split('.').count() > 2 {
            // A version, or an address in a network.
            self.version(digits);
            self.parts(after);
            return Some(1);
        }
        if let Some(money) = money {
            return Some(self.money(money, digits, after, next));
        }
        if after.is_empty() {
            return Some(self.plain(digits, next));
        }
        if let Some((from, to)) = range(core) {
            self.amount(from);
            self.say("to");
            return Some(self.core(to, next));
        }
        let n: Option<u64> = digits.parse().ok();
        let fraction = FRACTIONS.iter().find(|(f, _)| after == *f);
        match (after, n, fraction) {
            (_, _, Some((_, words))) => {
                self.amount(digits);
                self.say("and");
                self.say(words);
            }
            ("st" | "nd" | "rd" | "th", Some(n), _) => {
                // "19th December"
                if next.is_some_and(|w| full_month(w.trim_end_matches(CLOSING)).is_some()) {
                    self.say(digits);
                } else {
                    self.all(ordinal(n, self.accent));
                }
            }
            ("s" | "'s", Some(n), _) if n.is_multiple_of(10) && n >= 20 => {
                let mut words = year(n, self.accent);
                if let Some(last) = words.last_mut() {
                    *last = match last.strip_suffix('y') {
                        Some(stem) => format!("{stem}ies"),
                        None => format!("{last}s"),
                    };
                }
                self.all(words);
            }
            _ if self.unit(digits, after) => {}
            _ => self.parts(rest),
        }
        Some(1)
    }

    fn version(&mut self, digits: &str) {
        for (i, part) in digits.split('.').enumerate() {
            if i > 0 {
                self.say("point");
            }
            self.all(whole(part, self.accent));
        }
    }

    /// Digits that stand alone.
    fn plain(&mut self, digits: &str, next: Option<&str>) -> usize {
        let word = next.map_or("", |n| n.trim_end_matches(CLOSING));
        // "5 m" is a length, but "5 s" and "5 x" are unclear.
        if !matches!(word, "s" | "x" | "h" | "L" | "W") && self.unit(digits, word) {
            return 2;
        }
        // "RTX 4050"
        let name = |w: &str| w.len() > 1 && w.bytes().all(|b| b.is_ascii_uppercase());
        let after_name = self.last_word().is_some_and(name);
        let is_month = full_month(word).or_else(|| month(word)).is_some();
        match digits.parse::<u64>() {
            // `month` turns it into "the nineteenth of".
            Ok(1..=31) if is_month => self.say(digits),
            Ok(n) if after_name => self.all(pairs(n, self.accent)),
            Ok(n) if digits.len() == 4 => self.all(year(n, self.accent)),
            _ => self.amount(digits),
        }
        1
    }

    fn amount(&mut self, digits: &str) {
        let digits = digits.replace(',', "");
        let (before, after) = digits.split_once('.').unwrap_or((&digits, ""));
        if !before.is_empty() {
            self.all(whole(before, self.accent));
        }
        if !after.is_empty() {
            self.say("point");
            self.all(each(after));
        }
    }

    fn unit(&mut self, digits: &str, unit: &str) -> bool {
        let Some((_, one, many)) = UNITS.iter().find(|(short, ..)| *short == unit) else {
            return false;
        };
        self.amount(digits);
        let words = if digits == "1" { one } else { many };
        if self.accent == Accent::British {
            self.say(&words.replace("meter", "metre").replace("liter", "litre"));
        } else {
            self.say(words);
        }
        true
    }

    /// "$3.50", "£2m" and "$3 million". Returns how many it used.
    fn money(
        &mut self,
        money: &crate::tables::Money,
        digits: &str,
        after: &str,
        next: Option<&str>,
    ) -> usize {
        let word = next.map_or("", |n| n.trim_end_matches(CLOSING));
        let size = match after {
            "" => SIZES.iter().find(|(_, size)| *size == word),
            _ => SIZES.iter().find(|(short, _)| *short == after),
        };
        if let Some((_, size)) = size {
            self.amount(digits);
            self.say(size);
            self.say(money.many);
            return if after.is_empty() { 2 } else { 1 };
        }
        let (before, hundredths) = digits.split_once('.').unwrap_or((digits, ""));
        let parts: Option<u64> = hundredths.parse().ok();
        match parts.filter(|_| hundredths.len() == 2 && !money.part.is_empty()) {
            Some(0) if !before.bytes().any(|b| matches!(b, b'1'..=b'9')) => {
                self.say("zero");
                self.say(money.many);
            }
            Some(parts) => {
                let some = before.bytes().any(|b| matches!(b, b'1'..=b'9'));
                if some {
                    self.amount(before);
                    self.say(if before == "1" { money.one } else { money.many });
                }
                if some && parts > 0 {
                    self.say("and");
                }
                if parts > 0 {
                    self.all(cardinal(parts, self.accent));
                    self.say(if parts == 1 { money.part } else { money.parts });
                }
            }
            None => {
                self.amount(digits);
                self.say(if digits == "1" { money.one } else { money.many });
            }
        }
        if let Some(period) = after.strip_prefix('/') {
            self.say("per");
            self.parts(period);
        } else if let Some(to) = after.strip_prefix(['-', '–']) {
            self.say("to");
            return self.core(to, next);
        } else {
            self.parts(after);
        }
        1
    }

    /// 2026-12-19, 12/19/2026 (American) and 19/12/2026 (British).
    fn date(&mut self, core: &str) -> bool {
        let parts: Vec<&str> = core.split(['-', '/', '.']).collect();
        let numbers: Result<Vec<u64>, _> = parts.iter().map(|p| p.parse()).collect();
        let (y, m, d) = match numbers.as_deref() {
            Ok([y, m, d]) if parts[0].len() == 4 => (*y, *m, *d),
            Ok([a, b, y]) if parts[2].len() == 4 => {
                let day_first = self.accent == Accent::British || core.contains('.') || *a > 12;
                if day_first && *b <= 12 {
                    (*y, *b, *a)
                } else {
                    (*y, *a, *b)
                }
            }
            _ => return false,
        };
        if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
            return false;
        }
        let month = MONTHS[m as usize - 1];
        if self.accent == Accent::British {
            self.month(Some(d), month);
        } else {
            self.say(month);
            self.all(ordinal(d, self.accent));
        }
        self.mark(',');
        self.all(year(y, self.accent));
        true
    }

    /// 3:30, 15:05, 3:30pm and 3pm.
    fn time(&mut self, core: &str, next: Option<&str>) -> bool {
        let half = ["am", "pm", "AM", "PM"]
            .iter()
            .find_map(|half| Some((core.strip_suffix(half)?, *half)));
        let (clock, half) = half.map_or((core, None), |(clock, half)| (clock, Some(half)));
        let parts: Vec<&str> = clock.split(':').collect();
        let sizes_fit = parts[0].len() <= 2 && parts[1..].iter().all(|p| p.len() == 2);
        let numbers: Result<Vec<u64>, _> = parts.iter().map(|p| p.parse()).collect();
        let (hour, minute, second) = match numbers.as_deref() {
            Ok([h]) if half.is_some() => (*h, 0, None),
            Ok([h, m]) => (*h, *m, None),
            Ok([h, m, s]) => (*h, *m, Some(*s)),
            _ => return false,
        };
        if !sizes_fit || hour > 24 || minute > 59 {
            return false;
        }
        let next = next.unwrap_or_default().to_lowercase();
        let half_follows = matches!(next.trim_end_matches(CLOSING), "am" | "pm" | "a.m" | "p.m");
        self.all(cardinal(hour, self.accent));
        match minute {
            0 if second.is_some() => self.say("hours"),
            0 if half.is_some() || half_follows => {}
            0 if hour > 12 || hour == 0 => self.say("hundred"),
            0 => self.say("o'clock"),
            1..10 => {
                self.say("oh");
                self.all(cardinal(minute, self.accent));
            }
            _ => self.all(cardinal(minute, self.accent)),
        }
        if let Some(second) = second {
            self.say("and");
            self.all(cardinal(second, self.accent));
            self.say("seconds");
        }
        match half {
            Some("am" | "AM") => self.say("A M"),
            Some(_) => self.say("P M"),
            None => {}
        }
        true
    }

    /// Web and mail addresses.
    fn address(&mut self, core: &str) {
        let core = core.split_once("://").map_or(core, |(_, rest)| rest);
        let mut word = String::new();
        for c in core.trim_end_matches('/').chars().chain([' ']) {
            if c.is_ascii_alphanumeric() {
                word.push(c);
                continue;
            }
            self.parts(&std::mem::take(&mut word));
            self.say(match c {
                '.' => "dot",
                '/' => "slash",
                '@' => "at",
                '-' => "dash",
                '_' => "underscore",
                ':' => "colon",
                '?' => "question mark",
                '=' => "equals",
                '&' => "and",
                '#' => "hash",
                '%' => "percent",
                _ => "",
            });
        }
    }

    /// Splits "GPT-4", "well-known" and "R&D" at symbols and digits.
    fn parts(&mut self, core: &str) {
        let groups: Vec<&str> = core.split(['-', '.']).collect();
        let is_group = |p: &&str| p.len() > 1 && p.bytes().all(|b| b.is_ascii_digit());
        if groups.len() > 2 && groups.iter().all(is_group) {
            // A phone number.
            for (i, group) in groups.iter().enumerate() {
                if i > 0 {
                    self.mark(',');
                }
                self.all(each(group));
            }
            return;
        }
        let chars: Vec<char> = core.chars().collect();
        let mut from = 0;
        while from < chars.len() {
            let kind = Kind::of(chars[from]);
            let mut to = from + 1;
            while to < chars.len() && kind == Kind::of(chars[to]) && kind != Kind::Symbol {
                to += 1;
            }
            let part: String = chars[from..to].iter().collect();
            let next = chars.get(to);
            match kind {
                Kind::Digits => {
                    let decimals =
                        from >= 2 && chars[from - 1] == '.' && chars[from - 2].is_ascii_digit();
                    match part.parse() {
                        Ok(n) if part.len() <= 4 && !part.starts_with('0') && !decimals => {
                            self.all(pairs(n, self.accent));
                        }
                        _ => self.all(each(&part)),
                    }
                }
                Kind::Letters => {
                    let word = part.trim_matches('\'');
                    if word == "v" && next.is_some_and(char::is_ascii_digit) {
                        self.say("version");
                        let rest: String = chars[to..].iter().collect();
                        if rest.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
                            return self.version(&rest);
                        }
                    } else {
                        self.say(word);
                    }
                }
                Kind::Symbol => {
                    let inside = from > 0 && next.is_some();
                    self.say(match (chars[from], inside) {
                        ('&', _) => "and",
                        ('+', _) => "plus",
                        ('=', _) => "equals",
                        ('@', _) => "at",
                        ('%', _) => "percent",
                        ('×', _) => "times",
                        ('°', _) => "degrees",
                        ('.', true) if next.is_some_and(char::is_ascii_digit) => "point",
                        ('.', true) => "dot",
                        ('/', true) => "slash",
                        _ => "",
                    });
                }
                Kind::Nothing => {}
            }
            from = to;
        }
    }
}

#[derive(PartialEq, Clone, Copy)]
enum Kind {
    Letters,
    Digits,
    Symbol,
    Nothing,
}

impl Kind {
    fn of(c: char) -> Self {
        match c {
            'a'..='z' | 'A'..='Z' | '\'' => Self::Letters,
            '0'..='9' => Self::Digits,
            '&' | '+' | '=' | '@' | '%' | '×' | '°' | '.' | '/' => Self::Symbol,
            _ => Self::Nothing,
        }
    }
}

fn starts_with_digit(word: &str) -> bool {
    word.starts_with(|c: char| c.is_ascii_digit())
}

/// "U.S" and "a.m", without the last full stop.
fn is_initials(word: &str) -> bool {
    let letter = |p: &str| p.len() == 1 && p.as_bytes()[0].is_ascii_alphabetic();
    word.contains('.') && word.split('.').all(letter)
}

fn full_month(word: &str) -> Option<usize> {
    MONTHS.iter().position(|m| *m == word)
}

/// "Jan" and "Sept", without the full stop.
fn month(word: &str) -> Option<usize> {
    if word == "Sept" {
        return Some(8);
    }
    MONTHS
        .iter()
        .position(|m| word.len() == 3 && m.starts_with(word))
}

/// A day of a month, as in "19," or "19th". "5:30" is a time.
fn day(word: &str) -> Option<u64> {
    let word = word.trim_end_matches(CLOSING);
    let digits = ["st", "nd", "rd", "th"]
        .iter()
        .find_map(|t| word.strip_suffix(t))
        .unwrap_or(word);
    digits.parse().ok().filter(|d| (1..=31).contains(d))
}

/// "10–20" and "5-10km".
fn range(core: &str) -> Option<(&str, &str)> {
    let (from, to) = core.split_once(['–', '-'])?;
    let number = |s: &str| s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'.' | b','));
    let one = starts_with_digit(to) && !to.contains(['-', '–']);
    (number(from) && one).then_some((from, to))
}

/// "example.com" and "me@example.com", but not "e.g" or "3.5".
fn is_address(core: &str) -> bool {
    if let Some((name, host)) = core.split_once('@') {
        return !name.is_empty() && host.contains('.');
    }
    let host = core.split('/').next().unwrap_or_default();
    host.rsplit_once('.')
        .is_some_and(|(name, end)| SITES.contains(&end) && name.len() > 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn say(text: &str, accent: Accent) -> String {
        let mut out = String::new();
        for token in read(text, accent).0 {
            if !matches!(token, Token::Break | Token::Mark('.' | ',' | ';' | ':'))
                && !matches!(token, Token::Mark('!' | '?' | '…' | ')' | '”'))
                && !out.is_empty()
                && !out.ends_with(['\n', '(', '“'])
            {
                out.push(' ');
            }
            match token {
                Token::Word(word) => out += &word,
                Token::Mark(mark) => out.push(mark),
                Token::Break => out.push('\n'),
            }
        }
        out.trim().to_owned()
    }

    fn check(cases: &[(&str, &str)]) {
        for (text, words) in cases {
            assert_eq!(&say(text, Accent::American), words, "for {text}");
        }
    }

    #[test]
    fn numbers_are_written_out_and_the_rest_is_kept() {
        for (text, words) in [
            (
                "The bill came to $1,249.50 on 12/19/2026.",
                "The bill came to one thousand two hundred forty nine dollars and fifty cents on December nineteenth, twenty twenty six.",
            ),
            (
                "Naïve “Zoë” — said *no*.\r\n  Twice, e.g. here…\n",
                "Naïve “Zoë” — said *no*.\r\n  Twice, e.g. here…\n",
            ),
            (
                "(See 5 km, or 23:45.)  Then 3:30 pm\nand 7.",
                "(See five kilometers, or twenty three forty five.)  Then three thirty pm\nand seven.",
            ),
            (
                "On the 19 December we met. In 1984, 50% left",
                "On the nineteenth of December we met. In nineteen eighty four, fifty percent left",
            ),
            (
                "May 3 and 19 Dec. too",
                "May third and the nineteenth of December too",
            ),
            ("See https://a.org/42 now", "See https://a.org/42 now"),
            ("4", "four"),
            ("", ""),
        ] {
            assert_eq!(write_out(text, Accent::American), words);
        }
    }

    #[test]
    fn plain_text_stays_the_same() {
        check(&[
            ("Hello, world! How are you?", "Hello, world! How are you?"),
            ("“Yes,” she said (quietly).", "“Yes,” she said (quietly)."),
            ("It’s the dogs' bowl.", "It's the dogs bowl."),
            ("Wait... what?!", "Wait… what?"),
            ("one—two -- three", "one — two — three"),
            ("a well-known thing", "a well known thing"),
            ("Café Zürich", "Cafe Zurich"),
        ]);
    }

    #[test]
    fn numbers_are_written_out() {
        check(&[
            ("I have 3 cats.", "I have three cats."),
            (
                "1,234,567 people",
                "one million two hundred thirty four thousand five hundred sixty seven people",
            ),
            ("It is 3.14.", "It is three point one four."),
            ("-5 and ~7", "minus five and about seven"),
            ("the 1st and 22nd", "the first and twenty second"),
            (
                "in 1984 and the 1990s",
                "in nineteen eighty four and the nineteen nineties",
            ),
            ("pages 10–20", "pages ten to twenty"),
            ("2½ or 1/2", "two and a half or a half"),
            ("No. 5 is #1", "number five is number one"),
            (
                "call 555-010-4477",
                "call five five five, zero one zero, four four seven seven",
            ),
        ]);
    }

    #[test]
    fn money_units_and_percentages() {
        check(&[
            ("$3.50", "three dollars and fifty cents"),
            ("$0.00 or $5.00", "zero dollars or five dollars"),
            (
                "$1, $0.99 and £1.01",
                "one dollar, ninety nine cents and one pound and one penny",
            ),
            (
                "$3 million, £2m, €1.5bn.",
                "three million dollars, two million pounds, one point five billion euros.",
            ),
            ("$20/month", "twenty dollars per month"),
            (
                "50% off, 12.5 %",
                "fifty percent off, twelve point five percent",
            ),
            (
                "5km, 1 kg and 16 GB.",
                "five kilometers, one kilogram and sixteen gigabytes.",
            ),
            ("20°C", "twenty degrees Celsius"),
            ("5-10km", "five to ten kilometers"),
        ]);
        assert_eq!(say("5 km", Accent::British), "five kilometres");
    }

    #[test]
    fn dates_and_times() {
        check(&[
            (
                "December 19, 2026.",
                "December nineteenth, twenty twenty six.",
            ),
            (
                "on 19 December 2026",
                "on the nineteenth of December twenty twenty six",
            ),
            ("the 19th December", "the nineteenth of December"),
            ("Dec. 5th", "December fifth"),
            ("2026-12-19", "December nineteenth, twenty twenty six"),
            ("4/7/2025", "April seventh, twenty twenty five"),
            (
                "at 3:30pm or 15:05",
                "at three thirty P M or fifteen oh five",
            ),
            ("at 9:00 a.m. today", "at nine A M today"),
            ("until 9 p.m.", "until nine P M."),
            ("at 9:00", "at nine o'clock"),
            ("You may 5 times", "You may five times"),
        ]);
        let british = say("4/7/2025", Accent::British);
        assert_eq!(british, "the fourth of July, twenty twenty five");
    }

    #[test]
    fn names_of_things_and_addresses() {
        check(&[
            ("GPT-4 and the RTX 4050", "GPT four and the RTX forty fifty"),
            (
                "RX7600 v0.9.8",
                "RX seventy six hundred version zero point nine point eight",
            ),
            (
                "Dr. Smith vs. Mr. Jones, e.g. here",
                "Dr. Smith versus Mr. Jones, for example here",
            ),
            ("the U.S. army", "the U S army"),
            ("https://example.com/a-b/", "example dot com slash a dash b"),
            ("me@example.org", "me at example dot org"),
            ("R&D, C++", "R and D, C plus plus"),
            (
                "St. Paul on Main St. today",
                "Saint Paul on Main Street today",
            ),
        ]);
    }

    #[test]
    fn lines_end_only_where_a_new_thought_starts() {
        check(&[
            ("# Title\nText here\n\nNext", "Title\nText here\nNext"),
            ("- one\n- two", "one\ntwo"),
            ("a line that goes\non here", "a line that goes on here"),
            ("***\n\n---\n", ""),
        ]);
    }

    #[test]
    fn other_scripts_are_reported_and_emoji_are_not() {
        assert!(read("Hello 世界", Accent::American).1);
        assert!(!read("Hello 🎉 naïve", Accent::American).1);
        assert_eq!(say("Hi 🎉!", Accent::American), "Hi!");
    }

    #[test]
    fn strange_input_does_not_break_it() {
        for text in [
            "",
            " ",
            ".",
            "$",
            "$.",
            "-",
            "#",
            "'",
            "''",
            "1.",
            ".5",
            "1-",
            "-1-",
            "5:",
            ":5",
            "99:99",
            "1/0",
            "//",
            "@",
            "a@",
            "@b.c",
            "://",
            "v",
            "v.",
            "°",
            "½½",
            "1½½",
            "$-5",
            "$1-",
            "$1/",
            "0/0/0000",
            "2026-99-99",
            "St.",
            "No.",
            "Jan.",
            "31 Jan.",
            "\u{0}",
            "…",
            "((((",
            "))))",
            "1,,,2",
            "1e999",
            "999999999999999999999999 May",
            "~",
            "~~5~~",
        ] {
            for accent in [Accent::American, Accent::British] {
                read(text, accent);
                read(&format!("{text} {text}\n{text}"), accent);
            }
        }
    }
}
