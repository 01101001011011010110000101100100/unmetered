//! The speech models and the models that tell speakers apart: what they are,
//! which one suits a PC, and their files on disk. One download runs at a time.

use serde::{Deserialize, Serialize};
use std::{
    borrow::Cow,
    fs, io,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    thread,
};
use unmetered_desktop_core::{
    download::{CancellationToken, DownloadError, Source, download, partial_path},
    hardware::{Hardware, free_disk_bytes},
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

#[derive(Clone, Debug)]
pub struct ModelFile {
    pub name: &'static str,
    pub url: Cow<'static, str>,
    pub bytes: u64,
    pub sha256: Cow<'static, str>,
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
    pub speakers: SpeakersStatus,
    /// `None` when Windows does not report it.
    pub free_bytes: Option<u64>,
    pub download: Option<Progress>,
    pub failure: Option<Failure>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ModelStatus {
    pub tier: Tier,
    pub bytes: u64,
    pub memory_bytes: u64,
    pub word_errors: f32,
    pub cpu_speed: f32,
    pub gpu_speed: f32,
    pub installed: bool,
    /// Left over from an interrupted download.
    pub partial_bytes: u64,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SpeakersStatus {
    pub bytes: u64,
    pub installed: bool,
    pub partial_bytes: u64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub item: Item,
    pub received_bytes: u64,
    pub cancelling: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct Failure {
    pub item: Item,
    pub message: String,
}

/// Cheap to clone; all clones share the same state.
#[derive(Clone)]
pub struct Models {
    dir: Arc<Path>,
    catalog: Arc<[Model]>,
    speakers: Arc<[ModelFile; 2]>,
    state: Arc<Mutex<State>>,
}

#[derive(Default)]
struct State {
    active: Option<Active>,
    failure: Option<Failure>,
}

struct Active {
    item: Item,
    received: u64,
    cancel: CancellationToken,
}

impl Models {
    /// `catalog` must contain every tier once.
    pub fn new(dir: PathBuf, catalog: Vec<Model>, speakers: [ModelFile; 2]) -> Self {
        Self {
            dir: dir.into(),
            catalog: catalog.into(),
            speakers: speakers.into(),
            state: Arc::default(),
        }
    }

    pub fn snapshot(&self) -> Snapshot {
        let state = self.lock();
        Snapshot {
            models: self.catalog.iter().map(|m| self.status(m)).collect(),
            speakers: SpeakersStatus {
                bytes: self.speakers.iter().map(|f| f.bytes).sum(),
                installed: self.speakers.iter().all(|f| self.is_installed(f)),
                partial_bytes: self.speakers.iter().map(|f| self.received(f)).sum(),
            },
            free_bytes: self.free_bytes(),
            download: state.active.as_ref().map(|a| Progress {
                item: a.item,
                received_bytes: a.received,
                cancelling: a.cancel.is_cancelled(),
            }),
            failure: state.failure.clone(),
        }
    }

    /// The model file, if it is installed.
    pub fn installed_path(&self, tier: Tier) -> Option<PathBuf> {
        let file = &self.catalog.iter().find(|m| m.tier == tier)?.file;
        self.is_installed(file).then(|| self.path(file))
    }

    /// The models that tell speakers apart, in the order of `speaker_files`.
    pub fn speaker_paths(&self) -> Option<[PathBuf; 2]> {
        let all = self.speakers.iter().all(|f| self.is_installed(f));
        all.then(|| self.speakers.each_ref().map(|f| self.path(f)))
    }

    /// The preferred model if it is installed, otherwise the most accurate one.
    pub fn usable(&self, preferred: Option<Tier>) -> Option<Tier> {
        preferred
            .filter(|tier| self.installed_path(*tier).is_some())
            .or_else(|| {
                let installed = self
                    .catalog
                    .iter()
                    .rev()
                    .find(|m| self.is_installed(&m.file));
                installed.map(|m| m.tier)
            })
    }

    /// Starts in the background; follow it with `snapshot`.
    pub fn start_download(&self, item: Item) -> Result<(), String> {
        let files = self.files(item)?;
        let missing: Vec<_> = files
            .iter()
            .filter(|f| !self.is_installed(f))
            .cloned()
            .collect();
        let total: u64 = files.iter().map(|f| f.bytes).sum();
        let installed = total - missing.iter().map(|f| f.bytes).sum::<u64>();
        let mut state = self.lock();
        if state.active.is_some() {
            return Err("Another model is still downloading.".into());
        }
        if missing.is_empty() {
            return Ok(());
        }
        let cancel = CancellationToken::new();
        let this = self.clone();
        let token = cancel.clone();
        thread::Builder::new()
            .name("model-download".into())
            .spawn(move || this.run_download(item, &missing, installed, &token))
            .map_err(|_| "The download could not be started. Try again.")?;
        // The thread waits for this lock before it reports anything.
        state.failure = None;
        state.active = Some(Active {
            item,
            received: installed,
            cancel,
        });
        Ok(())
    }

    /// Stops the running download and deletes what it received.
    pub fn cancel_download(&self) {
        if let Some(active) = &self.lock().active {
            active.cancel.cancel();
        }
    }

    /// Removes the files and any partial download of them.
    pub fn delete(&self, item: Item) -> Result<(), String> {
        let files = self.files(item)?;
        let mut state = self.lock();
        if state.active.as_ref().is_some_and(|a| a.item == item) {
            return Err("This model is still downloading. Cancel the download first.".into());
        }
        let paths = files.iter().map(|f| self.path(f));
        for file in paths.flat_map(|path| [partial_path(&path), path]) {
            match fs::remove_file(&file) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => {
                    log::error!("deleting the {item:?} model failed: {:?}", e.kind());
                    return Err("The model could not be deleted. It may be in use.".into());
                }
                _ => {}
            }
        }
        if state.failure.as_ref().is_some_and(|f| f.item == item) {
            state.failure = None;
        }
        log::info!("deleted the {item:?} model");
        Ok(())
    }

    /// `installed` is the size of what is already there.
    fn run_download(
        &self,
        item: Item,
        files: &[ModelFile],
        installed: u64,
        cancel: &CancellationToken,
    ) {
        // Clears the entry even if the download panics.
        let _done = OnDrop(|| self.lock().active = None);
        log::info!("downloading the {item:?} model");
        let mut before = installed;
        let result = files.iter().try_for_each(|file| {
            let source = Source {
                url: &file.url,
                bytes: file.bytes,
                sha256: &file.sha256,
            };
            download(&source, &self.path(file), cancel, |received| {
                if let Some(active) = &mut self.lock().active {
                    active.received = before + received;
                }
            })?;
            before += file.bytes;
            Ok(())
        });
        match result {
            Ok(()) => log::info!("the {item:?} model is installed"),
            Err(DownloadError::Cancelled) => log::info!("download cancelled"),
            Err(e) => {
                log::error!("downloading the {item:?} model failed: {e:?}");
                self.lock().failure = Some(Failure {
                    item,
                    message: e.to_string(),
                });
            }
        }
    }

    fn status(&self, model: &Model) -> ModelStatus {
        ModelStatus {
            tier: model.tier,
            bytes: model.file.bytes,
            memory_bytes: model.memory_bytes,
            word_errors: model.word_errors,
            cpu_speed: model.cpu_speed,
            gpu_speed: model.gpu_speed,
            installed: self.is_installed(&model.file),
            partial_bytes: self.partial(&model.file),
        }
    }

    /// How much of a file is here, whether complete or not.
    fn received(&self, file: &ModelFile) -> u64 {
        if self.is_installed(file) {
            file.bytes
        } else {
            self.partial(file)
        }
    }

    fn partial(&self, file: &ModelFile) -> u64 {
        fs::metadata(partial_path(&self.path(file))).map_or(0, |m| m.len())
    }

    /// The final name is given only after the hash matched, so comparing the
    /// size is enough to notice a file that was changed later.
    fn is_installed(&self, file: &ModelFile) -> bool {
        fs::metadata(self.path(file)).is_ok_and(|m| m.is_file() && m.len() == file.bytes)
    }

    fn free_bytes(&self) -> Option<u64> {
        // The folder is created by the first download; ask its nearest parent.
        let dir = self.dir.ancestors().find(|d| d.is_dir())?;
        free_disk_bytes(dir)
    }

    fn files(&self, item: Item) -> Result<&[ModelFile], String> {
        if item == Item::Speakers {
            return Ok(&self.speakers[..]);
        }
        let model = self.catalog.iter().find(|m| Item::from(m.tier) == item);
        let model = model.ok_or("This model is not available.")?;
        Ok(std::slice::from_ref(&model.file))
    }

    fn path(&self, file: &ModelFile) -> PathBuf {
        self.dir.join(file.name)
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

struct OnDrop<F: FnMut()>(F);

impl<F: FnMut()> Drop for OnDrop<F> {
    fn drop(&mut self) {
        (self.0)();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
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
        assert!(models.snapshot().models.iter().all(|m| !m.installed));

        models.start_download(Item::Balanced).unwrap();
        let done = wait(&models);
        assert!(done.failure.is_none());
        let installed: Vec<_> = done.models.iter().map(|m| m.installed).collect();
        assert_eq!(installed, [false, true, false]);
        assert_eq!(models.usable(Some(Tier::Fast)), Some(Tier::Balanced));
        // Already there, so nothing is requested again.
        models.start_download(Item::Balanced).unwrap();
        assert!(models.snapshot().download.is_none());

        models.delete(Item::Balanced).unwrap();
        assert!(!models.snapshot().models[1].installed);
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
        assert!(models.snapshot().models.iter().all(|m| !m.installed));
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
        assert!(!done.models[0].installed);
        assert_eq!(done.models[0].partial_bytes, 0);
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
        assert!(done.models.iter().all(|m| m.partial_bytes == 0));
    }

    #[test]
    fn a_file_of_the_wrong_size_does_not_count_as_installed() {
        let dir = tempfile::tempdir().unwrap();
        let models = small_models(dir.path(), "http://127.0.0.1:1/");
        fs::create_dir_all(dir.path().join("models")).unwrap();
        fs::write(dir.path().join("models/ggml-base.bin"), "hell").unwrap();
        assert!(!models.snapshot().models[0].installed);
    }
}
