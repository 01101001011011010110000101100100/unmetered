use serde::{Deserialize, Serialize};
use unmetered_desktop_core::store::Document;
use unmetered_speak_core::models::ModelId;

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
    /// Use the graphics card where possible.
    pub gpu: bool,
    /// The last choices on the Speak page.
    pub voice: String,
    pub speed: f32,
    pub model: ModelId,
    /// `None` lets the model decide.
    pub language: Option<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            version: VERSION,
            theme: Theme::default(),
            gpu: true,
            voice: "af_heart".into(),
            speed: 1.0,
            model: ModelId::Small,
            language: None,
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
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_saved_format_is_stable() {
        let json = serde_json::to_string(&Settings::default()).unwrap();
        assert_eq!(
            json,
            r#"{"version":1,"theme":"system","gpu":true,"voice":"af_heart","speed":1.0,"model":"small","language":null}"#
        );
        // Saved by the version that could not speak yet.
        let old: Settings = serde_json::from_str(r#"{"version":1,"theme":"dark"}"#).unwrap();
        assert!(old.gpu && old.speed == 1.0);
    }

    #[test]
    fn unknown_versions_and_themes_are_rejected() {
        let newer: Settings = serde_json::from_str(r#"{"version":2}"#).unwrap();
        assert!(newer.validate().is_err());
        assert!(serde_json::from_str::<Settings>(r#"{"theme":"neon"}"#).is_err());
    }
}
