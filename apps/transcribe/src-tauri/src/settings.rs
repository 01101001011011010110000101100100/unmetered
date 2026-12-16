use crate::dictation;
use serde::{Deserialize, Serialize};
use unmetered_desktop_core::store::Document;
use unmetered_transcribe_core::models::Tier;

const VERSION: u32 = 1;

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug, Default)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    #[default]
    System,
    Light,
    Dark,
}

impl Theme {
    /// `None` follows Windows.
    pub fn native(self) -> Option<tauri::Theme> {
        match self {
            Self::System => None,
            Self::Light => Some(tauri::Theme::Light),
            Self::Dark => Some(tauri::Theme::Dark),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(default)]
pub struct Settings {
    version: u32,
    pub theme: Theme,
    /// `None` until the user chooses a model.
    pub tier: Option<Tier>,
    /// A Whisper language code. `None` detects the language.
    pub language: Option<String>,
    /// Use the graphics card where possible.
    pub gpu: bool,
    /// The system's id of a microphone. `None` follows Windows.
    pub microphone: Option<String>,
    /// Dictate into other programs. The app then stays in the tray.
    pub dictation: bool,
    /// Such as "Ctrl+Alt+KeyD".
    pub shortcut: String,
    /// Listen only while the shortcut is held, instead of until the next press.
    pub hold: bool,
    /// Show the words on the bar while the user speaks.
    pub live_words: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            version: VERSION,
            theme: Theme::default(),
            tier: None,
            language: None,
            gpu: true,
            microphone: None,
            dictation: false,
            shortcut: "Ctrl+Alt+KeyD".into(),
            hold: false,
            live_words: true,
        }
    }
}

impl Document for Settings {
    fn validate(&self) -> Result<(), String> {
        if self.version != VERSION {
            return Err(format!(
                "settings version {} is not supported",
                self.version
            ));
        }
        let is_code = |code: &str| {
            matches!(code.len(), 2..=3) && code.bytes().all(|b| b.is_ascii_lowercase())
        };
        if !self.language.as_deref().is_none_or(is_code) {
            return Err("the language is not a language code".into());
        }
        dictation::parse(&self.shortcut).map(drop)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_saved_format_is_stable() {
        let settings = Settings {
            theme: Theme::Dark,
            ..Default::default()
        };
        let json = serde_json::to_string(&settings).unwrap();
        assert_eq!(
            json,
            concat!(
                r#"{"version":1,"theme":"dark","tier":null,"language":null,"gpu":true,"#,
                r#""microphone":null,"dictation":false,"shortcut":"Ctrl+Alt+KeyD","hold":false,"live_words":true}"#
            )
        );
    }

    #[test]
    fn settings_from_version_0_1_still_load() {
        let old: Settings = serde_json::from_str(r#"{"version":1,"theme":"dark"}"#).unwrap();
        assert!(old.gpu && old.tier.is_none() && !old.dictation && old.live_words);
        assert_eq!(old.validate(), Ok(()));
    }

    #[test]
    fn only_language_codes_are_accepted() {
        for (code, valid) in [("en", true), ("yue", true), ("", false), ("../x", false)] {
            let settings = Settings {
                language: Some(code.into()),
                ..Default::default()
            };
            assert_eq!(settings.validate().is_ok(), valid, "{code}");
        }
    }

    #[test]
    fn unknown_themes_are_rejected() {
        assert!(serde_json::from_str::<Settings>(r#"{"theme":"neon"}"#).is_err());
    }
}
