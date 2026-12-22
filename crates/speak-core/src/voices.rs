//! The ready-made voices, and what all voices have in common.

use crate::models::ModelId;
use serde::Serialize;
use std::borrow::Cow;
use unmetered_pronounce::Accent;

/// The name of a sound whose text has no words for one.
pub(crate) const UNNAMED: &str = "Speech";

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Origin {
    Ready,
    /// The user's own, see `own`.
    Cloned,
    Described,
}

#[derive(Serialize, Clone, Debug)]
pub struct Voice {
    /// For ready-made voices the model's own name for it.
    pub id: Cow<'static, str>,
    pub name: Cow<'static, str>,
    /// What is known about it, for the user.
    pub about: Cow<'static, str>,
    /// The models that can speak in it, best first.
    pub models: &'static [ModelId],
    pub origin: Origin,
}

impl Voice {
    pub(crate) fn accent(&self) -> Accent {
        if self.id.starts_with('b') {
            Accent::British
        } else {
            Accent::American
        }
    }
}

const fn ready(
    models: &'static [ModelId],
    id: &'static str,
    name: &'static str,
    about: &'static str,
) -> Voice {
    Voice {
        id: Cow::Borrowed(id),
        name: Cow::Borrowed(name),
        about: Cow::Borrowed(about),
        models,
        origin: Origin::Ready,
    }
}

const fn small(id: &'static str, name: &'static str, about: &'static str) -> Voice {
    ready(&[ModelId::Small], id, name, about)
}

const fn expressive(id: &'static str, name: &'static str, about: &'static str) -> Voice {
    ready(&[ModelId::Expressive], id, name, about)
}

const US_WOMAN: &str = "American woman";
const US_MAN: &str = "American man";
const UK_WOMAN: &str = "British woman";
const UK_MAN: &str = "British man";

/// The English voices of Kokoro, the nine of Qwen3-TTS CustomVoice with the
/// descriptions of its authors, and the one of Chatterbox Turbo.
pub static VOICES: &[Voice] = &[
    small("af_heart", "Heart", US_WOMAN),
    small("af_bella", "Bella", US_WOMAN),
    small("af_nicole", "Nicole", US_WOMAN),
    small("af_aoede", "Aoede", US_WOMAN),
    small("af_kore", "Kore", US_WOMAN),
    small("af_sarah", "Sarah", US_WOMAN),
    small("af_nova", "Nova", US_WOMAN),
    small("af_sky", "Sky", US_WOMAN),
    small("af_alloy", "Alloy", US_WOMAN),
    small("af_jessica", "Jessica", US_WOMAN),
    small("af_river", "River", US_WOMAN),
    small("am_michael", "Michael", US_MAN),
    small("am_fenrir", "Fenrir", US_MAN),
    small("am_puck", "Puck", US_MAN),
    small("am_echo", "Echo", US_MAN),
    small("am_eric", "Eric", US_MAN),
    small("am_liam", "Liam", US_MAN),
    small("am_onyx", "Onyx", US_MAN),
    small("am_santa", "Santa", US_MAN),
    small("am_adam", "Adam", US_MAN),
    small("bf_emma", "Emma", UK_WOMAN),
    small("bf_isabella", "Isabella", UK_WOMAN),
    small("bf_alice", "Alice", UK_WOMAN),
    small("bf_lily", "Lily", UK_WOMAN),
    small("bm_george", "George", UK_MAN),
    small("bm_fable", "Fable", UK_MAN),
    small("bm_lewis", "Lewis", UK_MAN),
    small("bm_daniel", "Daniel", UK_MAN),
    expressive("ryan", "Ryan", "English man, dynamic"),
    expressive("aiden", "Aiden", "American man, sunny and clear"),
    expressive("vivian", "Vivian", "Chinese woman, bright"),
    expressive("serena", "Serena", "Chinese woman, warm and gentle"),
    expressive("uncle_fu", "Uncle Fu", "Chinese man, low and mellow"),
    expressive("dylan", "Dylan", "Chinese man from Beijing, youthful"),
    expressive("eric", "Eric", "Chinese man from Sichuan, lively"),
    expressive("ono_anna", "Ono Anna", "Japanese woman, playful"),
    expressive("sohee", "Sohee", "Korean woman, warm"),
    ready(&[ModelId::Turbo], "turbo", "Turbo", "English"),
];

pub fn find(id: &str) -> Option<&'static Voice> {
    VOICES.iter().find(|v| v.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_voice_has_its_own_id() {
        for (i, voice) in VOICES.iter().enumerate() {
            assert!(!VOICES[i + 1..].iter().any(|v| v.id == voice.id));
        }
    }
}
