//! Brings together what was said and who spoke when.

use crate::{Segment, Turn};

/// Says for each segment who spoke it, and returns how many people that are.
/// People are numbered in the order in which they first say something. A
/// segment in which the speaker changes is split between two sentences. The
/// text itself stays the same.
pub fn label(segments: &[Segment], turns: &[Turn]) -> (Vec<Segment>, usize) {
    if turns.is_empty() {
        return (segments.to_vec(), 0);
    }
    let mut out: Vec<Segment> = Vec::new();
    for segment in segments {
        let main = speaker(turns, segment.start_ms, segment.end_ms, None);
        let mut first = true;
        for mut part in sentences(segment) {
            let who = speaker(turns, part.start_ms, part.end_ms, main);
            match out.last_mut().filter(|last| !first && last.speaker == who) {
                Some(last) => {
                    last.text.push_str(&part.text);
                    last.end_ms = part.end_ms;
                }
                None => {
                    part.speaker = who;
                    out.push(part);
                }
            }
            first = false;
        }
    }
    let mut order = Vec::new();
    for speaker in out.iter_mut().filter_map(|s| s.speaker.as_mut()) {
        let known = order.iter().position(|p| p == speaker);
        *speaker = known.unwrap_or_else(|| {
            order.push(*speaker);
            order.len() - 1
        });
    }
    (out, order.len())
}

/// Who speaks most between two times, or else closest to them. The times of
/// sentences are guessed, so only a clear difference outweighs `usual`.
fn speaker(turns: &[Turn], start: u64, end: u64, usual: Option<usize>) -> Option<usize> {
    let mut spoken: Vec<u64> = Vec::new();
    for turn in turns {
        let both = turn
            .end_ms
            .min(end)
            .saturating_sub(turn.start_ms.max(start));
        if both > 0 {
            if spoken.len() <= turn.speaker {
                spoken.resize(turn.speaker + 1, 0);
            }
            spoken[turn.speaker] += both;
        }
    }
    let most = (0..spoken.len()).max_by_key(|&s| (spoken[s], std::cmp::Reverse(s)));
    match (most, usual) {
        (Some(most), Some(usual)) => {
            let usually = spoken.get(usual).copied().unwrap_or(0);
            Some(if spoken[most] > 2 * usually {
                most
            } else {
                usual
            })
        }
        (Some(most), None) => Some(most),
        (None, Some(usual)) => Some(usual),
        (None, None) => turns
            .iter()
            .min_by_key(|t| {
                let before = start.saturating_sub(t.end_ms);
                before.max(t.start_ms.saturating_sub(end))
            })
            .map(|t| t.speaker),
    }
}

/// Splits a segment after each sentence. Whisper gives times for whole
/// segments only, so each sentence gets a share of the time by its length.
fn sentences(segment: &Segment) -> Vec<Segment> {
    let mut ends = Vec::new();
    let mut letters = segment.text.char_indices().peekable();
    while let Some((at, letter)) = letters.next() {
        let next = letters.peek().map(|&(_, c)| c);
        let ended = match letter {
            '.' | '?' | '!' | '…' => next.is_some_and(char::is_whitespace),
            '。' | '？' | '！' => next.is_some_and(char::is_alphanumeric),
            _ => false,
        };
        if ended {
            ends.push(at + letter.len_utf8());
        }
    }
    ends.push(segment.text.len());
    let total = segment.text.chars().count().max(1) as u64;
    let length = segment.end_ms.saturating_sub(segment.start_ms);
    let (mut from, mut done) = (0, 0);
    ends.into_iter()
        .map(|end| {
            let text = &segment.text[from..end];
            let at = |letters: u64| segment.start_ms + length * letters / total;
            let start_ms = at(done);
            from = end;
            done += text.chars().count() as u64;
            Segment {
                start_ms,
                end_ms: at(done),
                text: text.into(),
                speaker: None,
            }
        })
        .collect()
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

    fn turn(start_ms: u64, end_ms: u64, speaker: usize) -> Turn {
        Turn {
            start_ms,
            end_ms,
            speaker,
        }
    }

    fn who(segments: &[Segment]) -> Vec<(&str, Option<usize>)> {
        let pairs = segments.iter().map(|s| (s.text.as_str(), s.speaker));
        pairs.collect()
    }

    #[test]
    fn each_segment_gets_its_main_speaker_in_order_of_speech() {
        let segments = [
            segment(0, 2000, " Hello."),
            segment(2000, 4000, " Hi."),
            segment(4000, 5000, " So."),
            // Nobody was heard here; the last turn is the closest.
            segment(9000, 9500, " Bye."),
        ];
        let turns = [turn(100, 2100, 4), turn(1800, 4100, 2), turn(4100, 6000, 4)];
        let (labelled, people) = label(&segments, &turns);
        assert_eq!(people, 2);
        assert_eq!(
            who(&labelled),
            [
                (" Hello.", Some(0)),
                (" Hi.", Some(1)),
                (" So.", Some(0)),
                (" Bye.", Some(0))
            ]
        );
    }

    #[test]
    fn a_segment_with_two_speakers_is_split_between_sentences() {
        let text = " How are you today? I am fine, thanks. And you?";
        let turns = [turn(0, 1900, 0), turn(1900, 3700, 1), turn(3700, 4700, 0)];
        let (labelled, _) = label(&[segment(0, 4700, text)], &turns);
        assert_eq!(
            who(&labelled),
            [
                (" How are you today?", Some(0)),
                (" I am fine, thanks.", Some(1)),
                (" And you?", Some(0))
            ]
        );
        assert_eq!(labelled[0].end_ms, labelled[1].start_ms);
        assert_eq!(labelled[2].end_ms, 4700);
        // Split only where the speaker changes.
        let (labelled, _) = label(&[segment(0, 4700, text)], &[turn(0, 4700, 0)]);
        assert_eq!(who(&labelled), [(text, Some(0))]);
    }

    #[test]
    fn numbers_and_text_without_spaces_are_handled() {
        let parts = sentences(&segment(0, 1000, " It costs 3.50 now. 今日は。晴れです。"));
        let texts: Vec<_> = parts.iter().map(|p| p.text.as_str()).collect();
        assert_eq!(texts, [" It costs 3.50 now.", " 今日は。", "晴れです。"]);
    }

    #[test]
    fn without_voices_nothing_changes() {
        let segments = [segment(0, 5, " x")];
        let (labelled, people) = label(&segments, &[]);
        assert_eq!((labelled.as_slice(), people), (segments.as_slice(), 0));
        assert_eq!(label(&[], &[turn(0, 1, 0)]).1, 0);
    }
}
