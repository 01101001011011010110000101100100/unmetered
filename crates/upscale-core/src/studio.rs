//! The one image that is open, and enlarging it in the background. Works on a
//! copy, so the user's file is never touched.

use crate::{
    engine::{Live, MAX_FILE_BYTES, copy, enlarge, message, remove, short_task, too_large},
    models::ModelId,
};
use serde::Serialize;
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    thread,
    time::Instant,
};
use unmetered_desktop_core::process::{Canceller, RunError};
use unmetered_upscale_protocol::{BEFORE, Failure, RESULT, Request, SMALL, fit_factor};

pub use crate::engine::{Format, Options};

const COPY: &str = "original";

/// Everything the window shows.
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    /// An image is being checked.
    pub opening: bool,
    pub image: Option<Image>,
    pub work: Option<Work>,
    pub result: Option<ResultImage>,
    /// Why the last work failed.
    pub failure: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Image {
    /// Different for every opened image.
    pub id: u64,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub transparent: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Work {
    pub model: ModelId,
    pub scale: u32,
    #[serde(flatten)]
    pub live: Live,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ResultImage {
    /// Different for every result.
    pub id: u64,
    pub model: ModelId,
    pub scale: u32,
    pub width: u32,
    pub height: u32,
    /// How many pixels became one in the small copy.
    pub fit_factor: u32,
    pub seconds: f32,
    pub saved: bool,
}

/// Cheap to clone; all clones share the same state.
#[derive(Clone)]
pub struct Studio(Arc<Inner>);

struct Inner {
    dir: PathBuf,
    engine: PathBuf,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    shown: Snapshot,
    /// The file the user chose, which saving must not replace.
    source: PathBuf,
    /// For the next folder.
    last_id: u64,
    canceller: Option<Arc<Canceller>>,
}

impl Studio {
    /// Removes what an earlier run may have left in `dir`.
    pub fn new(dir: PathBuf, engine: PathBuf) -> Self {
        remove(&dir);
        Self(Arc::new(Inner {
            dir,
            engine,
            state: Mutex::default(),
        }))
    }

    pub fn snapshot(&self) -> Snapshot {
        self.0.lock().shown.clone()
    }

    /// Returns when the image is ready to be shown. After an error, the image
    /// that was open before stays.
    pub fn open(&self, path: &Path) -> Result<(), String> {
        let id = {
            let mut state = self.0.lock();
            if state.shown.work.is_some() || state.shown.opening {
                return Err("Wait until the current image is done, or stop it.".into());
            }
            state.shown.opening = true;
            state.last_id += 1;
            state.last_id
        };
        let opened = self.0.open(path, id);
        let mut state = self.0.lock();
        state.shown.opening = false;
        let unneeded = match opened {
            Ok(image) => {
                state.source = path.into();
                let shown = Snapshot {
                    image: Some(image),
                    ..Snapshot::default()
                };
                let old = std::mem::replace(&mut state.shown, shown);
                Ok([old.image.map(|i| i.id), old.result.map(|r| r.id)])
            }
            Err(message) => Err(message),
        };
        drop(state);
        match unneeded {
            Ok(ids) => {
                ids.into_iter().for_each(|id| self.0.forget(id));
                Ok(())
            }
            Err(message) => {
                self.0.forget(Some(id));
                Err(message)
            }
        }
    }

    /// Fails while an image is being opened or enlarged.
    pub fn check_idle(&self) -> Result<(), String> {
        let state = self.0.lock();
        if state.shown.work.is_some() || state.shown.opening {
            return Err("Wait until the current image is done, or stop it.".into());
        }
        Ok(())
    }

    /// Closes the image, unless something is happening with it.
    pub fn clear(&self) {
        if self.check_idle().is_err() {
            return;
        }
        let old = std::mem::take(&mut self.0.lock().shown);
        self.0.forget(old.image.map(|i| i.id));
        self.0.forget(old.result.map(|r| r.id));
    }

    /// Starts in the background; follow it with `snapshot`. The last result
    /// stays until there is a new one.
    pub fn enlarge(&self, options: Options) -> Result<(), String> {
        let mut state = self.0.lock();
        if state.shown.work.is_some() || state.shown.opening {
            return Err("Wait until the current image is done, or stop it.".into());
        }
        let image = state.shown.image.as_ref().ok_or("Choose an image first.")?;
        let image = image.id;
        state.shown.failure = None;
        state.shown.work = Some(Work {
            model: options.model,
            scale: options.scale,
            live: Live::default(),
        });
        state.last_id += 1;
        let id = state.last_id;
        let canceller = Arc::new(Canceller::default());
        state.canceller = Some(canceller.clone());
        drop(state);
        let inner = self.0.clone();
        thread::spawn(move || inner.work(image, id, &options, &canceller));
        Ok(())
    }

    pub fn stop(&self) {
        if let Some(canceller) = &self.0.lock().canceller {
            canceller.cancel();
        }
    }

    /// Stops the work and deletes the copies.
    pub fn close(&self) {
        self.stop();
        remove(&self.0.dir);
    }

    /// Suggests a name for the result, without its ending.
    pub fn suggested_name(&self) -> Option<String> {
        let state = self.0.lock();
        let name = Path::new(&state.shown.image.as_ref()?.name).file_stem()?;
        let scale = state.shown.result.as_ref()?.scale;
        Some(format!("{} {scale}x", name.to_string_lossy()))
    }

    /// Returns once the file is complete.
    pub fn save(&self, to: &Path, format: Format) -> Result<(), String> {
        let (id, source) = {
            let state = self.0.lock();
            let result = state.shown.result.as_ref();
            let result = result.ok_or("There is no result to save.")?;
            (result.id, state.source.clone())
        };
        if same_file(to, &source) {
            return Err("This would replace your original image. Choose another name.".into());
        }
        let result = self.0.folder(id).join(RESULT);
        let saved = match format {
            Format::Png => copy(&result, to).map_err(|e| {
                log::error!("saving as PNG failed: {:?}", e.kind());
                "The image could not be saved there. Check that the disk is not full, or try another folder."
                    .to_owned()
            }),
            Format::Jpeg => {
                let request = Request::Jpeg {
                    image: result,
                    output: to.into(),
                };
                short_task(&self.0.engine, &request).map(drop).map_err(|e| {
                    log::error!("saving as JPEG failed: {e:?}");
                    match e {
                        RunError::Failed(Failure::Disk) => {
                            "The image could not be saved there. Check that the disk is not full, or try another folder."
                        }
                        _ => "The JPEG could not be made. Save it as PNG instead.",
                    }
                    .to_owned()
                })
            }
        };
        if saved.is_err() {
            let _ = fs::remove_file(to); // half a file is of no use
        }
        saved?;
        if let Some(result) = &mut self.0.lock().shown.result
            && result.id == id
        {
            result.saved = true;
        }
        Ok(())
    }

    /// A file for the window: "<image>/before", "<result>/small" or
    /// "<result>/<column>-<row>".
    pub fn view(&self, name: &str) -> Option<PathBuf> {
        let (id, file) = name.split_once('/')?;
        let id = id.parse::<u64>().ok()?;
        let is_tile = || {
            let (column, row) = file.split_once('-')?;
            let digits =
                |n: &str| (1..=3).contains(&n.len()) && n.bytes().all(|b| b.is_ascii_digit());
            (digits(column) && digits(row)).then_some(())
        };
        (file == BEFORE || file == SMALL || is_tile().is_some())
            .then(|| self.0.folder(id).join(file))
    }
}

impl Inner {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn folder(&self, id: u64) -> PathBuf {
        self.dir.join(id.to_string())
    }

    fn forget(&self, id: Option<u64>) {
        if let Some(id) = id {
            remove(&self.folder(id));
        }
    }

    fn open(&self, path: &Path, id: u64) -> Result<Image, String> {
        let cannot_read = |e: io::Error| {
            log::error!("reading an image failed: {:?}", e.kind());
            "This file could not be opened. Check that it still exists.".to_owned()
        };
        let about = fs::metadata(path).map_err(cannot_read)?;
        if !about.is_file() {
            return Err("Choose an image file.".into());
        }
        if about.len() > MAX_FILE_BYTES {
            return Err(too_large());
        }
        let folder = self.folder(id);
        let copy = folder.join(COPY);
        fs::create_dir_all(&folder)
            .and_then(|()| fs::copy(path, &copy))
            .map_err(cannot_read)?;
        let request = Request::Open {
            image: copy,
            folder,
        };
        let (width, height, transparent) = short_task(&self.engine, &request).map_err(|e| {
            log::error!("opening an image failed: {e:?}");
            message(e)
        })?;
        let name = path.file_name().unwrap_or_default();
        Ok(Image {
            id,
            name: name.to_string_lossy().into_owned(),
            width,
            height,
            transparent,
        })
    }

    fn work(&self, image: u64, id: u64, options: &Options, canceller: &Canceller) {
        let start = Instant::now();
        let image = self.folder(image).join(COPY);
        let done = enlarge(
            &self.engine,
            &image,
            &self.folder(id),
            options,
            true,
            canceller,
            |live| {
                if let Some(work) = &mut self.lock().shown.work {
                    work.live = live.clone();
                }
            },
        );
        let mut state = self.lock();
        state.shown.work = None;
        state.canceller = None;
        let unneeded = match done {
            Ok((width, height)) => {
                let result = ResultImage {
                    id,
                    model: options.model,
                    scale: options.scale,
                    width,
                    height,
                    fit_factor: fit_factor(width, height),
                    seconds: start.elapsed().as_secs_f32(),
                    saved: false,
                };
                state.shown.result.replace(result).map(|old| old.id)
            }
            Err(e) => {
                if e != RunError::Cancelled {
                    log::error!("enlarging failed: {e:?}");
                    state.shown.failure = Some(message(e));
                }
                Some(id)
            }
        };
        drop(state);
        self.forget(unneeded);
    }
}

fn same_file(a: &Path, b: &Path) -> bool {
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false, // one of them does not exist
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::tests::{options, png, stand_in};
    use std::time::Duration;

    struct Setup {
        dir: tempfile::TempDir,
        studio: Studio,
    }

    impl Setup {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let studio = Studio::new(dir.path().join("work"), stand_in());
            Self { dir, studio }
        }

        fn image(&self, name: &str, width: u32) -> PathBuf {
            let path = self.dir.path().join(name);
            fs::write(&path, png(width)).unwrap();
            path
        }

        fn wait(&self, until: impl Fn(&Snapshot) -> bool) -> Snapshot {
            for _ in 0..500 {
                let now = self.studio.snapshot();
                if until(&now) {
                    return now;
                }
                thread::sleep(Duration::from_millis(20));
            }
            panic!("took too long");
        }

        fn enlarge(&self) -> Snapshot {
            self.studio.enlarge(options()).unwrap();
            self.wait(|s| s.work.is_none())
        }

        /// How many folders with copies there are.
        fn folders(&self) -> usize {
            fs::read_dir(self.dir.path().join("work")).map_or(0, Iterator::count)
        }
    }

    #[test]
    fn an_image_is_opened_enlarged_and_saved() {
        let setup = Setup::new();
        let path = setup.image("cat.png", 30);
        setup.studio.open(&path).unwrap();
        let now = setup.enlarge();
        let result = now.result.unwrap();
        assert_eq!(
            (result.width, result.height, result.saved),
            (120, 80, false)
        );
        assert_eq!(setup.studio.suggested_name().unwrap(), "cat 4x");
        for name in ["before", "small", "0-0"] {
            let id = if name == "before" {
                now.image.as_ref().unwrap().id
            } else {
                result.id
            };
            assert!(setup.studio.view(&format!("{id}/{name}")).unwrap().exists());
        }

        let message = setup.studio.save(&path, Format::Png).unwrap_err();
        assert!(message.contains("original"));
        assert_eq!(fs::read(&path).unwrap(), png(30));
        for (name, format) in [("a.png", Format::Png), ("a.jpg", Format::Jpeg)] {
            let to = setup.dir.path().join(name);
            setup.studio.save(&to, format).unwrap();
            assert_eq!(fs::read(to).unwrap(), png(30));
        }
        assert!(setup.studio.snapshot().result.unwrap().saved);
        let nowhere = setup.dir.path().join("missing/a.png");
        assert!(setup.studio.save(&nowhere, Format::Png).is_err());

        setup.studio.check_idle().unwrap();
        setup.studio.clear();
        assert!(setup.studio.snapshot().image.is_none());
        assert_eq!(setup.folders(), 0);
        setup.studio.open(&path).unwrap();
        setup.studio.close();
        assert_eq!(setup.folders(), 0);
    }

    #[test]
    fn only_the_current_image_and_result_are_kept() {
        let setup = Setup::new();
        setup.studio.open(&setup.image("a.png", 30)).unwrap();
        let first = setup.enlarge().result.unwrap().id;
        let second = setup.enlarge().result.unwrap().id;
        assert_ne!(first, second);
        setup.wait(|_| setup.folders() == 2);

        fs::write(setup.dir.path().join("b.png"), "no image").unwrap();
        let message = setup.studio.open(&setup.dir.path().join("b.png"));
        assert!(message.unwrap_err().contains("damaged"));
        assert!(setup.studio.open(setup.dir.path()).is_err());
        assert_eq!(setup.studio.snapshot().result.unwrap().id, second);
        setup.wait(|_| setup.folders() == 2);

        setup.studio.open(&setup.image("c.png", 31)).unwrap();
        assert!(setup.studio.snapshot().result.is_none());
        setup.wait(|_| setup.folders() == 1);
    }

    #[test]
    fn stopping_keeps_the_image_and_allows_another_try() {
        let setup = Setup::new();
        setup.studio.open(&setup.image("a.png", 13)).unwrap();
        setup.studio.enlarge(options()).unwrap();
        let now = setup.wait(|s| {
            s.work
                .as_ref()
                .is_some_and(|w| w.live.seconds_left.is_some())
        });
        assert_eq!(now.work.unwrap().live.gpu.unwrap(), "Fake GPU");
        assert!(setup.studio.enlarge(options()).is_err());
        assert!(setup.studio.open(&setup.image("b.png", 30)).is_err());
        setup.studio.stop();
        let now = setup.wait(|s| s.work.is_none());
        assert!(now.failure.is_none() && now.result.is_none() && now.image.is_some());
        setup.studio.open(&setup.image("b.png", 30)).unwrap();
        assert!(setup.enlarge().result.is_some());
    }

    #[test]
    fn the_processor_takes_over_when_the_graphics_card_fails() {
        let setup = Setup::new();
        setup.studio.open(&setup.image("a.png", 14)).unwrap();
        assert!(setup.enlarge().result.is_some());
        setup.studio.open(&setup.image("b.png", 15)).unwrap();
        let now = setup.enlarge();
        assert!(now.result.is_none() && now.failure.unwrap().contains("memory"));
    }

    #[test]
    fn the_window_reaches_only_its_own_files() {
        let studio = Setup::new().studio;
        assert!(studio.view("3/12-0").is_some());
        for name in [
            "3/original",
            "3/result.png",
            "../x/small",
            "3/..",
            "3/../4/small",
            "3/1-",
            "x",
        ] {
            assert!(studio.view(name).is_none(), "{name}");
        }
    }
}
