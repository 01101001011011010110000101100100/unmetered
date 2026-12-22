//! The voice models: what they are, whether a PC can run them well, and their
//! files on disk.

use serde::{Deserialize, Serialize};
use std::{path::PathBuf, sync::Arc};
pub use unmetered_desktop_core::library::ModelFile;
use unmetered_desktop_core::{
    hardware::Hardware,
    library::{self, Files, Library},
};

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "kebab-case")]
pub enum ModelId {
    /// Kokoro 82M: ready-made voices on any PC.
    #[default]
    Small,
    /// Qwen3-TTS 1.7B CustomVoice: ready-made voices that follow directions.
    Expressive,
    /// Qwen3-TTS 1.7B Base
    Cloning,
    /// Qwen3-TTS 0.6B Base
    CloningSmall,
    /// Qwen3-TTS 1.7B VoiceDesign
    Description,
    /// Chatterbox Multilingual
    Languages,
    /// Chatterbox Turbo: one voice so far.
    Turbo,
}

impl ModelId {
    /// The languages to choose from. The others speak English only.
    pub fn languages(self) -> &'static [&'static str] {
        match self {
            Self::Small | Self::Turbo => &[],
            Self::Expressive | Self::Cloning | Self::CloningSmall | Self::Description => {
                &["zh", "en", "fr", "de", "it", "ja", "ko", "pt", "ru", "es"]
            }
            // It also knows Japanese, but only with a dictionary that its file
            // does not contain.
            Self::Languages => &[
                "ar", "da", "de", "el", "en", "es", "fi", "fr", "hi", "it", "ko", "ms", "nl", "no",
                "pl", "pt", "sv", "sw", "tr", "zh",
            ],
        }
    }
}

/// A downloadable voice model. The measurements come from
/// `spikes/tts-01/README.md` (Ryzen 5 5600G, Radeon RX 7600, English).
#[derive(Clone, Debug)]
pub struct Model {
    pub id: ModelId,
    pub file: ModelFile,
    /// Seconds of speech per second of work, for a long text.
    pub gpu_speed: f32,
    /// `None` when it was not measured.
    pub cpu_speed: Option<f32>,
    /// Peak use of the graphics card's memory.
    pub gpu_bytes: u64,
}

macro_rules! file {
    ($folder:literal, $name:literal, $bytes:literal, $sha256:literal) => {
        ModelFile {
            name: $name,
            url: concat!(
                "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/6cfb9fb92f11caa4c99665eff95f9ed44daad818/",
                $folder,
                $name
            )
            .into(),
            bytes: $bytes,
            sha256: $sha256.into(),
        }
    };
}

/// Kokoro and Qwen3-TTS (Apache-2.0) and Chatterbox (MIT), converted by the
/// audio.cpp project.
pub fn catalog() -> Vec<Model> {
    vec![
        Model {
            id: ModelId::Small,
            file: file!(
                "Kokoro-82M-GGUF/",
                "kokoro-82m-q8_0.gguf",
                189_550_976,
                "9a4ca6176460cdc8c7845b804c0bbe85a4791ee3ffff568a3fdadbb708c63f47"
            ),
            gpu_speed: 11.9,
            cpu_speed: Some(2.2),
            gpu_bytes: 2_267_000_000,
        },
        Model {
            id: ModelId::Expressive,
            file: file!(
                "Qwen3-TTS-12Hz-1.7B-CustomVoice-GGUF/",
                "qwen3-tts-12hz-1.7b-customvoice-q8_0.gguf",
                2_817_055_200,
                "c8ac3f94b6e73f137c0e7ecc9270bc8faec7a476ff799b87e48844d1d0987ac3"
            ),
            gpu_speed: 2.0,
            cpu_speed: Some(0.4),
            gpu_bytes: 5_852_000_000,
        },
        Model {
            id: ModelId::Cloning,
            file: file!(
                "Qwen3-TTS-12Hz-1.7B-Base-GGUF/",
                "qwen3-tts-12hz-1.7b-base-q8_0_v2.gguf",
                2_695_186_240,
                "92641a8022d521efd79a5db45e952589b3f2b781680f9abfcf26f075d37b86c6"
            ),
            gpu_speed: 1.7,
            cpu_speed: None,
            gpu_bytes: 5_797_000_000,
        },
        Model {
            id: ModelId::CloningSmall,
            file: file!(
                "Qwen3-TTS-12Hz-0.6B-Base-GGUF/",
                "qwen3-tts-12hz-0.6b-base-q8_0.gguf",
                1_991_217_728,
                "c7d0e6c9485a25ae1f6a4c0796f0023230a0051c44cbd2bd05d73770f2cce637"
            ),
            gpu_speed: 3.1,
            cpu_speed: Some(0.6),
            gpu_bytes: 5_051_000_000,
        },
        Model {
            id: ModelId::Description,
            file: file!(
                "Qwen3-TTS-12Hz-1.7B-VoiceDesign-GGUF/",
                "qwen3-tts-12hz-1.7b-voicedesign-q8_0.gguf",
                2_817_000_064,
                "b86e03d1d2077bbaed157ab7a7fc646c3e309e69afa52c5e1c86b622b4715057"
            ),
            gpu_speed: 1.6,
            cpu_speed: None,
            gpu_bytes: 4_392_000_000,
        },
        Model {
            id: ModelId::Languages,
            file: file!(
                "Chatterbox-GGUF/",
                "chatterbox-q8_0.gguf",
                2_088_399_204,
                "45d71d8d248ba831014813bbbbba74c7d786dd9447c02090fe05c44344f69453"
            ),
            gpu_speed: 2.0,
            cpu_speed: None,
            gpu_bytes: 3_270_000_000,
        },
        Model {
            id: ModelId::Turbo,
            file: file!(
                "Chatterbox-Turbo-GGUF/",
                "chatterbox-turbo-q8_0.gguf",
                699_102_368,
                "acf02bed2b9ac94e271a01f556526818161a28009120f2337b9e8e10035c42b6"
            ),
            gpu_speed: 1.9,
            cpu_speed: Some(0.4),
            gpu_bytes: 2_431_000_000,
        },
    ]
}

/// The small model runs well everywhere. The others are slower than listening
/// on a processor, so they need a graphics card with enough memory.
pub fn suits(model: &Model, pc: &Hardware) -> bool {
    model.cpu_speed.is_some_and(|speed| speed > 1.0)
        || pc.vulkan && pc.gpus.iter().any(|g| g.dedicated_bytes >= model.gpu_bytes)
}

/// Everything the Models page shows, read fresh each time.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub models: Vec<ModelStatus>,
    /// `None` when Windows does not report it.
    pub free_bytes: Option<u64>,
    pub download: Option<library::Progress<ModelId>>,
    pub failure: Option<library::Failure<ModelId>>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ModelStatus {
    pub id: ModelId,
    pub gpu_speed: f32,
    pub cpu_speed: Option<f32>,
    pub gpu_bytes: u64,
    pub languages: &'static [&'static str],
    #[serde(flatten)]
    pub files: Files,
}

/// Cheap to clone; all clones share the same state.
#[derive(Clone)]
pub struct Models {
    catalog: Arc<[Model]>,
    library: Library<ModelId>,
}

impl Models {
    pub fn new(dir: PathBuf, catalog: Vec<Model>) -> Self {
        let items = catalog.iter().map(|m| (m.id, vec![m.file.clone()]));
        Self {
            library: Library::new(dir, items.collect()),
            catalog: catalog.into(),
        }
    }

    pub fn snapshot(&self) -> Snapshot {
        // First, so a download that ends meanwhile is not shown as missing.
        let download = self.library.progress();
        let status = |m: &Model| ModelStatus {
            id: m.id,
            gpu_speed: m.gpu_speed,
            cpu_speed: m.cpu_speed,
            gpu_bytes: m.gpu_bytes,
            languages: m.id.languages(),
            files: self.library.status(m.id),
        };
        Snapshot {
            models: self.catalog.iter().map(status).collect(),
            free_bytes: self.library.free_bytes(),
            failure: self.library.failure(),
            download,
        }
    }

    /// The file of an installed model.
    pub fn path(&self, id: ModelId) -> Option<PathBuf> {
        self.library.paths(id)?.into_iter().next()
    }

    /// The models that this PC runs faster than listening.
    pub fn suitable(&self, pc: &Hardware) -> Vec<ModelId> {
        let suitable = self.catalog.iter().filter(|m| suits(m, pc));
        suitable.map(|m| m.id).collect()
    }

    /// Starts in the background; follow it with `snapshot`.
    pub fn start_download(&self, id: ModelId) -> Result<(), String> {
        self.library.start_download(id)
    }

    /// Stops the running download and deletes what it received.
    pub fn cancel_download(&self) {
        self.library.cancel_download();
    }

    pub fn delete(&self, id: ModelId) -> Result<(), String> {
        self.library.delete(id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use unmetered_desktop_core::hardware::Gpu;

    fn pc(dedicated_bytes: u64, vulkan: bool) -> Hardware {
        Hardware {
            vulkan,
            gpus: vec![Gpu {
                name: "GPU".into(),
                dedicated_bytes,
            }],
            ..Default::default()
        }
    }

    #[test]
    fn the_catalog_is_pinned_and_has_no_doubles() {
        let models = catalog();
        assert_eq!(models.len(), 7);
        for (i, m) in models.iter().enumerate() {
            assert!(m.file.url.starts_with("https://huggingface.co/"));
            assert!(m.file.url.ends_with(m.file.name));
            assert!(!m.file.url.contains("/main/"));
            assert_eq!(m.file.sha256.len(), 64);
            let same = |o: &Model| o.id == m.id || o.file.name == m.file.name;
            assert!(!models[i + 1..].iter().any(same));
        }
    }

    #[test]
    fn large_models_need_a_graphics_card_with_enough_memory() {
        let dir = tempfile::tempdir().unwrap();
        let models = Models::new(dir.path().into(), catalog());
        assert_eq!(models.suitable(&pc(8_573_157_376, true)).len(), 7);
        assert_eq!(models.suitable(&pc(8_573_157_376, false)), [ModelId::Small]);
        assert_eq!(models.suitable(&Hardware::default()), [ModelId::Small]);
        let four_gb = models.suitable(&pc(4_294_967_296, true));
        assert!(four_gb.contains(&ModelId::Turbo) && !four_gb.contains(&ModelId::Cloning));
    }

    #[test]
    fn files_that_are_already_there_are_found_and_deleted_one_at_a_time() {
        let dir = tempfile::tempdir().unwrap();
        let mut small = catalog();
        for m in &mut small {
            m.file.bytes = 5;
        }
        for m in &small[..2] {
            fs::write(dir.path().join(m.file.name), "hello").unwrap();
        }
        let models = Models::new(dir.path().into(), small);
        let installed = || -> Vec<_> {
            let all = models.snapshot().models.into_iter();
            all.filter(|m| m.files.installed).map(|m| m.id).collect()
        };
        assert_eq!(installed(), [ModelId::Small, ModelId::Expressive]);
        // Nothing is downloaded again.
        models.start_download(ModelId::Small).unwrap();
        assert!(models.snapshot().download.is_none());
        models.delete(ModelId::Small).unwrap();
        assert_eq!(installed(), [ModelId::Expressive]);
    }

    #[test]
    fn the_page_gets_the_names_it_expects() {
        let dir = tempfile::tempdir().unwrap();
        let models = Models::new(dir.path().into(), catalog());
        let json = serde_json::to_value(models.snapshot()).unwrap();
        let model = &json["models"][3];
        assert_eq!(model["id"], "cloning-small");
        assert_eq!(model["partialBytes"], 0);
        assert_eq!(model["installed"], false);
    }
}
