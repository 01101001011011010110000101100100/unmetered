//! The speech models and the models that tell speakers apart: what they are,
//! which one suits a PC, and their files on disk. One download runs at a time.

use serde::{Deserialize, Serialize};
use std::{borrow::Cow, path::PathBuf, sync::Arc};
pub use unmetered_desktop_core::library::ModelFile;
use unmetered_desktop_core::{
    hardware::Hardware,
    library::{self, Files, Library},
};

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Tier {
    Fast,
    Balanced,
    Accurate,
}

/// Something that can be downloaded and deleted as a whole.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Item {
    Fast,
    Balanced,
    Accurate,
    /// Both models for telling speakers apart.
    Speakers,
}

impl From<Tier> for Item {
    fn from(tier: Tier) -> Self {
        match tier {
            Tier::Fast => Self::Fast,
            Tier::Balanced => Self::Balanced,
            Tier::Accurate => Self::Accurate,
        }
    }
}

/// A downloadable speech model. The measurements come from `spikes/trn-01/README.md`
/// (Ryzen 5 5600G, Radeon RX 7600, read English speech).
#[derive(Clone, Debug)]
pub struct Model {
    pub tier: Tier,
    pub file: ModelFile,
    /// Peak memory of the engine on the processor.
    pub memory_bytes: u64,
    /// Wrong words per 100.
    pub word_errors: f32,
    /// Minutes of audio per minute of work.
    pub cpu_speed: f32,
    pub gpu_speed: f32,
}

/// Pinned to one revision, so the files behind these links cannot change.
macro_rules! whisper_cpp {
    ($file:literal) => {
        Cow::Borrowed(concat!(
            "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/",
            $file
        ))
    };
}

/// OpenAI Whisper models (MIT) converted by the whisper.cpp project.
pub fn catalog() -> Vec<Model> {
    vec![
        Model {
            tier: Tier::Fast,
            file: ModelFile {
                name: "ggml-base.bin",
                url: whisper_cpp!("ggml-base.bin"),
                bytes: 147_951_465,
                sha256: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe".into(),
            },
            memory_bytes: 267_000_000,
            word_errors: 9.0,
            cpu_speed: 15.0,
            gpu_speed: 131.0,
        },
        Model {
            tier: Tier::Balanced,
            file: ModelFile {
                name: "ggml-small.bin",
                url: whisper_cpp!("ggml-small.bin"),
                bytes: 487_601_967,
                sha256: "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b".into(),
            },
            memory_bytes: 681_000_000,
            word_errors: 4.4,
            cpu_speed: 4.8,
            gpu_speed: 70.0,
        },
        Model {
            tier: Tier::Accurate,
            file: ModelFile {
                name: "ggml-large-v3-turbo-q8_0.bin",
                url: whisper_cpp!("ggml-large-v3-turbo-q8_0.bin"),
                bytes: 874_188_075,
                sha256: "317eb69c11673c9de1e1f0d459b253999804ec71ac4c23c17ecf5fbe24e259a1".into(),
            },
            memory_bytes: 1_076_000_000,
            word_errors: 3.0,
            cpu_speed: 1.2,
            gpu_speed: 53.0,
        },
    ]
}

/// Who speaks when: pyannote segmentation 3.0 (MIT), which notices changes of
/// the speaker, and WeSpeaker CAM++ (Apache-2.0), which tells voices apart. In
/// this order. Pinned like the speech models.
pub fn speaker_files() -> [ModelFile; 2] {
    [
        ModelFile {
            name: "speaker-turns.onnx",
            url: "https://huggingface.co/onnx-community/pyannote-segmentation-3.0/resolve/733a93b6473d019a773298e08cefa686894b1854/onnx/model.onnx".into(),
            bytes: 5_986_908,
            sha256: "057ee564753071c0b09b5b611648b50ac188d50846bff5f01e9f7bbf1591ea25".into(),
        },
        ModelFile {
            name: "speaker-voices.onnx",
            url: "https://huggingface.co/Wespeaker/wespeaker-voxceleb-campplus/resolve/acf623ad8ca746e50baa432255cf8fc57c669c45/voxceleb_CAM%2B%2B.onnx".into(),
            bytes: 29_292_449,
            sha256: "b50810498b5bcf5773d086f6993d344476bd0c88b566a41e8d801aaf8461efad".into(),
        },
    ]
}

/// A starting point, not a limit: every model can be used on every PC.
pub fn recommend(pc: &Hardware) -> Tier {
    const GB: u64 = 1_000_000_000;
    // Tells graphics cards apart from graphics built into a processor, which
    // are too slow for the largest model.
    let graphics_card = pc.vulkan && pc.gpus.iter().any(|g| g.dedicated_bytes >= 3 * GB);
    if graphics_card {
        Tier::Accurate
    } else if pc.threads >= 8 && pc.memory_bytes >= 7 * GB {
        Tier::Balanced
    } else {
        Tier::Fast
    }
}

/// Everything the Models page shows, read fresh each time.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub models: Vec<ModelStatus>,
    pub speakers: Files,
    /// `None` when Windows does not report it.
    pub free_bytes: Option<u64>,
    pub download: Option<Progress>,
    pub failure: Option<Failure>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ModelStatus {
    pub tier: Tier,
    pub memory_bytes: u64,
    pub word_errors: f32,
    pub cpu_speed: f32,
    pub gpu_speed: f32,
    #[serde(flatten)]
    pub files: Files,
}

pub type Progress = library::Progress<Item>;
pub type Failure = library::Failure<Item>;

/// Cheap to clone; all clones share the same state.
#[derive(Clone)]
pub struct Models {
    catalog: Arc<[Model]>,
    library: Library<Item>,
}

impl Models {
    /// `catalog` must contain every tier once.
    pub fn new(dir: PathBuf, catalog: Vec<Model>, speakers: [ModelFile; 2]) -> Self {
        let speech = catalog
            .iter()
            .map(|m| (m.tier.into(), vec![m.file.clone()]));
        let items = speech
            .chain([(Item::Speakers, speakers.to_vec())])
            .collect();
        Self {
            library: Library::new(dir, items),
            catalog: catalog.into(),
        }
    }

    pub fn snapshot(&self) -> Snapshot {
        // First, so a download that ends meanwhile is not shown as missing.
        let download = self.library.progress();
        Snapshot {
            models: self.catalog.iter().map(|m| self.status(m)).collect(),
            speakers: self.library.status(Item::Speakers),
            free_bytes: self.library.free_bytes(),
            failure: self.library.failure(),
            download,
        }
    }

    /// The model file, if it is installed.
    pub fn installed_path(&self, tier: Tier) -> Option<PathBuf> {
        self.library.paths(tier.into())?.pop()
    }

    /// The models that tell speakers apart, in the order of `speaker_files`.
    pub fn speaker_paths(&self) -> Option<[PathBuf; 2]> {
        self.library.paths(Item::Speakers)?.try_into().ok()
    }

    /// The preferred model if it is installed, otherwise the most accurate one.
    pub fn usable(&self, preferred: Option<Tier>) -> Option<Tier> {
        let installed = |tier: &Tier| self.installed_path(*tier).is_some();
        preferred
            .filter(installed)
            .or_else(|| self.catalog.iter().rev().map(|m| m.tier).find(installed))
    }

    /// Starts in the background; follow it with `snapshot`.
    pub fn start_download(&self, item: Item) -> Result<(), String> {
        self.library.start_download(item)
    }

    /// Stops the running download and deletes what it received.
    pub fn cancel_download(&self) {
        self.library.cancel_download();
    }

    /// Removes the files and any partial download of them.
    pub fn delete(&self, item: Item) -> Result<(), String> {
        self.library.delete(item)
    }

    fn status(&self, model: &Model) -> ModelStatus {
        ModelStatus {
            tier: model.tier,
            memory_bytes: model.memory_bytes,
            word_errors: model.word_errors,
            cpu_speed: model.cpu_speed,
            gpu_speed: model.gpu_speed,
            files: self.library.status(model.tier.into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        io::{Read, Write},
        net::TcpListener,
        path::Path,
        thread,
        time::{Duration, Instant},
    };
    use unmetered_desktop_core::hardware::Gpu;

    const GB: u64 = 1_000_000_000;

    fn pc(threads: usize, memory: u64, gpu: Option<u64>, vulkan: bool) -> Hardware {
        Hardware {
            threads,
            memory_bytes: memory,
            vulkan,
            gpus: gpu
                .map(|dedicated_bytes| Gpu {
                    name: "GPU".into(),
                    dedicated_bytes,
                })
                .into_iter()
                .collect(),
            ..Default::default()
        }
    }

    #[test]
    fn recommendations_follow_the_hardware() {
        let cases = [
            (pc(12, 20 * GB, Some(8 * GB), true), Tier::Accurate),
            // No Vulkan driver, so the card cannot be used.
            (pc(12, 20 * GB, Some(8 * GB), false), Tier::Balanced),
            // Graphics built into the processor.
            (pc(12, 16 * GB, Some(GB / 2), true), Tier::Balanced),
            (pc(4, 16 * GB, None, true), Tier::Fast),
            (pc(12, 4 * GB, None, false), Tier::Fast),
            (Hardware::default(), Tier::Fast),
        ];
        for (hardware, tier) in cases {
            assert_eq!(recommend(&hardware), tier, "{hardware:?}");
        }
    }

    #[test]
    fn the_catalog_is_complete_and_pinned() {
        let models = catalog();
        let tiers: Vec<_> = models.iter().map(|m| m.tier).collect();
        assert_eq!(tiers, [Tier::Fast, Tier::Balanced, Tier::Accurate]);
        for m in &models {
            assert!(m.file.url.ends_with(m.file.name));
        }
        for file in models.into_iter().map(|m| m.file).chain(speaker_files()) {
            assert!(file.url.starts_with("https://huggingface.co/"));
            assert!(!file.url.contains("/main/"));
            assert_eq!(file.sha256.len(), 64);
            assert!(
                file.sha256
                    .bytes()
                    .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
            );
        }
    }

    /// Every file is the five bytes "hello" from `url`.
    fn small_models(dir: &Path, url: &str) -> Models {
        let mut models = catalog();
        let mut speakers = speaker_files();
        for file in models.iter_mut().map(|m| &mut m.file).chain(&mut speakers) {
            file.url = Cow::Owned(url.to_owned());
            file.bytes = 5;
            file.sha256 = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824".into();
        }
        Models::new(dir.join("models"), models, speakers)
    }

    /// Sends the same reply to every request after `delay`.
    fn serve(body: &'static str, delay: Duration) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/model", listener.local_addr().unwrap());
        thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let _ = stream.read(&mut [0; 2048]);
                thread::sleep(delay);
                let length = body.len();
                let _ = write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n{body}"
                );
            }
        });
        url
    }

    fn wait(models: &Models) -> Snapshot {
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            let snapshot = models.snapshot();
            if snapshot.download.is_none() {
                return snapshot;
            }
            assert!(Instant::now() < deadline, "the download did not end");
            thread::sleep(Duration::from_millis(5));
        }
    }

    #[test]
    fn a_model_can_be_installed_and_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let models = small_models(dir.path(), &serve("hello", Duration::ZERO));
        assert!(models.snapshot().models.iter().all(|m| !m.files.installed));

        models.start_download(Item::Balanced).unwrap();
        let done = wait(&models);
        assert!(done.failure.is_none());
        let installed: Vec<_> = done.models.iter().map(|m| m.files.installed).collect();
        assert_eq!(installed, [false, true, false]);
        assert_eq!(models.usable(Some(Tier::Fast)), Some(Tier::Balanced));
        // Already there, so nothing is requested again.
        models.start_download(Item::Balanced).unwrap();
        assert!(models.snapshot().download.is_none());

        models.delete(Item::Balanced).unwrap();
        assert!(!models.snapshot().models[1].files.installed);
        models.delete(Item::Balanced).unwrap();
    }

    #[test]
    fn both_speaker_models_are_one_download() {
        let dir = tempfile::tempdir().unwrap();
        let models = small_models(dir.path(), &serve("hello", Duration::ZERO));
        assert!(models.speaker_paths().is_none());
        // Closed after the first file.
        fs::create_dir_all(dir.path().join("models")).unwrap();
        fs::write(dir.path().join("models/speaker-turns.onnx"), "hello").unwrap();
        let before = models.snapshot().speakers;
        assert_eq!((before.partial_bytes, before.installed), (5, false));

        models.start_download(Item::Speakers).unwrap();
        assert!(wait(&models).failure.is_none());
        let [turns, voices] = models.speaker_paths().unwrap();
        assert!(turns.is_file() && voices.ends_with("speaker-voices.onnx"));
        assert!(models.snapshot().models.iter().all(|m| !m.files.installed));
        assert!(models.usable(None).is_none());

        models.delete(Item::Speakers).unwrap();
        assert_eq!(models.snapshot().speakers.partial_bytes, 0);
    }

    #[test]
    fn a_wrong_file_is_reported_until_the_next_try() {
        let dir = tempfile::tempdir().unwrap();
        let models = small_models(dir.path(), &serve("jello", Duration::ZERO));
        models.start_download(Item::Fast).unwrap();
        let done = wait(&models);
        assert_eq!(done.failure.map(|f| f.item), Some(Item::Fast));
        assert!(!done.models[0].files.installed);
        assert_eq!(done.models[0].files.partial_bytes, 0);
        models.delete(Item::Fast).unwrap();
        assert!(models.snapshot().failure.is_none());
    }

    #[test]
    fn one_download_at_a_time_and_cancel_stops_it() {
        let dir = tempfile::tempdir().unwrap();
        let models = small_models(dir.path(), &serve("hello", Duration::from_secs(5)));
        models.start_download(Item::Fast).unwrap();
        assert!(models.start_download(Item::Balanced).is_err());
        assert!(models.delete(Item::Fast).is_err());
        models.delete(Item::Balanced).unwrap();

        models.cancel_download();
        let done = wait(&models);
        assert!(done.failure.is_none());
        assert!(done.models.iter().all(|m| m.files.partial_bytes == 0));
    }

    #[test]
    fn a_file_of_the_wrong_size_does_not_count_as_installed() {
        let dir = tempfile::tempdir().unwrap();
        let models = small_models(dir.path(), "http://127.0.0.1:1/");
        fs::create_dir_all(dir.path().join("models")).unwrap();
        fs::write(dir.path().join("models/ggml-base.bin"), "hell").unwrap();
        assert!(!models.snapshot().models[0].files.installed);
    }
}
