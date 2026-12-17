//! Decides which pieces of speech belong to the same person.
//!
//! The limits were chosen on 43 videos (VoxConverse) and 5 meetings (AMI) with
//! known speakers. See docs/products/transcribe.md for the results.

/// One voice in one window of the recording.
pub struct Voice {
    pub window: usize,
    /// How long it speaks alone there.
    pub seconds: f32,
    /// Its fingerprint, with the length 1.
    pub print: Vec<f32>,
}

/// Distances up to this are joined first, step by step.
const JOIN: f32 = 0.5;
/// Groups whose averages are at least this similar are the same person. An
/// average is steadier than a single piece, so this can be strict.
const SAME: f32 = 0.65;
/// Shorter pieces do not form groups, they only join one.
const CLEAR_SECONDS: f32 = 1.0;
/// A person speaks for at least this long, and for this part of all speech.
/// Otherwise every cough in a long meeting would become a person.
const PERSON_SECONDS: f32 = 8.0;
const PERSON_PART: f32 = 0.01;
/// The time and memory for grouping grow with the square of this.
const MOST_PIECES: usize = 4000;

/// The person for each voice, counted from 0. `people` is how many there are,
/// if that is known.
pub fn group(voices: &[Voice], people: Option<usize>) -> Vec<usize> {
    let mut clear: Vec<&Voice> = voices
        .iter()
        .filter(|v| v.seconds >= CLEAR_SECONDS)
        .collect();
    if clear.len() < 2 {
        clear = voices.iter().collect();
    }
    if clear.is_empty() {
        return Vec::new();
    }
    if clear.len() > MOST_PIECES {
        let all = clear.len();
        clear = (0..MOST_PIECES)
            .map(|i| clear[i * all / MOST_PIECES])
            .collect();
    }
    let joins = joins(&clear);
    let mut limit = JOIN;
    let mut persons = persons(&clear, &joins, limit);
    if let Some(people) = people {
        // Too few: people with similar voices were joined.
        while persons.len() < people && limit > 0.1 {
            limit -= 0.05;
            persons = self::persons(&clear, &joins, limit);
        }
    }
    merge(&mut persons, people);
    let prints: Vec<Vec<f32>> = persons.into_iter().map(|p| unit(p.sum)).collect();
    assign(voices, &prints)
}

struct Person {
    /// All fingerprints added up, longer pieces counting more.
    sum: Vec<f32>,
    seconds: f32,
}

/// Joins the two closest groups again and again ("average linkage"). Returns
/// each join with its distance.
fn joins(voices: &[&Voice]) -> Vec<(usize, usize, f32)> {
    let n = voices.len();
    let mut distances = vec![0.0; n * n];
    for a in 0..n {
        for b in 0..a {
            let d = 1.0 - dot(&voices[a].print, &voices[b].print);
            distances[a * n + b] = d;
            distances[b * n + a] = d;
        }
    }
    let mut sizes = vec![1.0_f32; n];
    let mut open = vec![true; n];
    let mut joins = Vec::new();
    // Follows nearest neighbours until two groups are each other's nearest.
    // This finds the same joins as always searching all pairs, but faster.
    let mut chain: Vec<usize> = Vec::new();
    while joins.len() + 1 < n {
        let last = match chain.last() {
            Some(&last) => last,
            None => {
                let Some(first) = open.iter().position(|&o| o) else {
                    break;
                };
                chain.push(first);
                first
            }
        };
        let before = chain.len().checked_sub(2).map(|i| chain[i]);
        let row = &distances[last * n..(last + 1) * n];
        // On a tie the one before wins, or the chain could go in circles.
        let mut nearest = before.unwrap_or(usize::MAX);
        let mut distance = before.map_or(f32::INFINITY, |b| row[b]);
        for (other, &d) in row.iter().enumerate() {
            if open[other] && other != last && d < distance {
                (nearest, distance) = (other, d);
            }
        }
        if nearest == usize::MAX {
            break; // only with numbers that are not numbers
        }
        if Some(nearest) != before {
            chain.push(nearest);
            continue;
        }
        chain.truncate(chain.len() - 2);
        joins.push((last, nearest, distance));
        open[last] = false;
        let (x, y) = (sizes[last], sizes[nearest]);
        for other in (0..n).filter(|&o| open[o] && o != nearest) {
            let d =
                (x * distances[last * n + other] + y * distances[nearest * n + other]) / (x + y);
            distances[nearest * n + other] = d;
            distances[other * n + nearest] = d;
        }
        sizes[nearest] += x;
    }
    joins
}

fn persons(voices: &[&Voice], joins: &[(usize, usize, f32)], limit: f32) -> Vec<Person> {
    let mut parents: Vec<usize> = (0..voices.len()).collect();
    fn root(parents: &mut [usize], mut i: usize) -> usize {
        while parents[i] != i {
            parents[i] = parents[parents[i]];
            i = parents[i];
        }
        i
    }
    for &(a, b, _) in joins.iter().filter(|j| j.2 <= limit) {
        let (a, b) = (root(&mut parents, a), root(&mut parents, b));
        parents[a] = b;
    }
    let mut groups: Vec<Option<Person>> = voices.iter().map(|_| None).collect();
    for (i, voice) in voices.iter().enumerate() {
        let group = &mut groups[root(&mut parents, i)];
        let person = group.get_or_insert_with(|| Person {
            sum: vec![0.0; voice.print.len()],
            seconds: 0.0,
        });
        person.seconds += voice.seconds;
        add(&mut person.sum, &voice.print, voice.seconds);
    }
    let groups: Vec<Person> = groups.into_iter().flatten().collect();
    let all: f32 = groups.iter().map(|p| p.seconds).sum();
    let longest = groups.iter().map(|p| p.seconds).fold(0.0, f32::max);
    let least = PERSON_SECONDS.max(PERSON_PART * all).min(longest);
    groups.into_iter().filter(|p| p.seconds >= least).collect()
}

/// Joins the most similar persons while they are alike or there are too many.
fn merge(persons: &mut Vec<Person>, people: Option<usize>) {
    while persons.len() > people.unwrap_or(1).max(1) {
        let prints: Vec<Vec<f32>> = persons.iter().map(|p| unit(p.sum.clone())).collect();
        let pairs = (0..prints.len()).flat_map(|a| (0..a).map(move |b| (a, b)));
        let closest = pairs
            .map(|(a, b)| (a, b, dot(&prints[a], &prints[b])))
            .max_by(|x, y| x.2.total_cmp(&y.2));
        let Some((a, b, similarity)) = closest else {
            return;
        };
        if people.is_none() && similarity < SAME {
            return;
        }
        let gone = persons.swap_remove(a); // b < a, so b keeps its place
        persons[b].seconds += gone.seconds;
        add(&mut persons[b].sum, &gone.sum, 1.0);
    }
}

/// The most similar person for each voice. Voices of one window are different
/// people, because the first model has already told them apart.
fn assign(voices: &[Voice], persons: &[Vec<f32>]) -> Vec<usize> {
    let mut out = Vec::with_capacity(voices.len());
    for together in voices.chunk_by(|a, b| a.window == b.window) {
        let similar: Vec<Vec<f32>> = together
            .iter()
            .map(|v| persons.iter().map(|p| dot(&v.print, p)).collect())
            .collect();
        let mut best = (f32::NEG_INFINITY, Vec::new());
        choose(&similar, &mut Vec::new(), 0.0, persons.len(), &mut best);
        out.extend(best.1);
    }
    out
}

/// Tries every way to give the voices different persons, as far as there are
/// enough. There are at most three voices in a window.
fn choose(
    similar: &[Vec<f32>],
    chosen: &mut Vec<usize>,
    sum: f32,
    persons: usize,
    best: &mut (f32, Vec<usize>),
) {
    let Some(voice) = similar.get(chosen.len()) else {
        if sum > best.0 || best.1.is_empty() {
            *best = (sum, chosen.clone());
        }
        return;
    };
    for (person, similarity) in voice.iter().enumerate() {
        if chosen.len() < persons && chosen.contains(&person) {
            continue;
        }
        chosen.push(person);
        choose(similar, chosen, sum + similarity, persons, best);
        chosen.pop();
    }
}

fn dot(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(a, b)| a * b).sum()
}

fn add(sum: &mut [f32], values: &[f32], factor: f32) {
    sum.iter_mut()
        .zip(values)
        .for_each(|(s, v)| *s += v * factor);
}

pub fn unit(mut print: Vec<f32>) -> Vec<f32> {
    let length = dot(&print, &print).sqrt();
    if length > 0.0 {
        print.iter_mut().for_each(|v| *v /= length);
    }
    print
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A voice near one of four directions, a little different each time.
    fn voice(window: usize, person: usize, seconds: f32) -> Voice {
        let mut print: Vec<f32> = (0..16)
            .map(|i| ((window * 31 + i * 17) % 13) as f32 / 90.0)
            .collect();
        print[person] += 1.0;
        Voice {
            window,
            seconds,
            print: unit(print),
        }
    }

    fn conversation() -> Vec<Voice> {
        (0..30).map(|i| voice(i, i % 3, 4.0)).collect()
    }

    #[test]
    fn similar_voices_are_one_person() {
        let voices = conversation();
        let persons = group(&voices, None);
        for (i, person) in persons.iter().enumerate() {
            assert_eq!(*person, persons[i % 3]);
        }
        assert!(persons[0] != persons[1] && persons[1] != persons[2] && persons[0] != persons[2]);
    }

    #[test]
    fn a_short_unknown_noise_is_not_a_new_person() {
        let mut voices = conversation();
        voices.push(voice(30, 9, 2.0));
        let persons = group(&voices, None);
        assert_eq!(persons.iter().max(), Some(&2));
    }

    #[test]
    fn a_known_number_of_people_is_kept() {
        for people in 1..=3 {
            let persons = group(&conversation(), Some(people));
            assert_eq!(persons.iter().max(), Some(&(people - 1)));
        }
    }

    #[test]
    fn voices_at_the_same_time_are_different_people() {
        let mut voices = conversation();
        voices.push(voice(40, 0, 3.0));
        voices.push(voice(40, 0, 3.0));
        let persons = group(&voices, None);
        assert_ne!(persons[30], persons[31]);
    }

    #[test]
    fn nothing_and_a_single_voice_work() {
        assert!(group(&[], None).is_empty());
        assert_eq!(group(&[voice(0, 0, 0.4)], Some(5)), [0]);
        // Three voices at once, but only one person found.
        let same = [voice(0, 0, 9.0), voice(0, 0, 9.0), voice(0, 0, 9.0)];
        assert_eq!(group(&same, Some(1)), [0, 0, 0]);
    }
}
