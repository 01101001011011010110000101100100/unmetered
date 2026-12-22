//! Model files that the user downloads once, keeps and deletes: where they are
//! on disk and the one download that runs at a time.

use crate::{
    download::{CancellationToken, DownloadError, Source, download, partial_path},
    hardware::free_disk_bytes,
};
use serde::Serialize;
use std::{
    borrow::Cow,
    fmt::Debug,
    fs, io,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    thread,
};

#[derive(Clone, Debug)]
pub struct ModelFile {
    pub name: &'static str,
    /// Pinned to one revision, so the file behind it cannot change.
    pub url: Cow<'static, str>,
    pub bytes: u64,
    pub sha256: Cow<'static, str>,
}

/// Names something that is downloaded and deleted as a whole.
pub trait Id: Copy + PartialEq + Debug + Send + Sync + 'static {}
impl<T: Copy + PartialEq + Debug + Send + Sync + 'static> Id for T {}

/// What is on disk for one item.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Files {
    pub bytes: u64,
    pub installed: bool,
    /// Received so far, if it is not complete.
    pub partial_bytes: u64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Progress<I> {
    pub item: I,
    pub received_bytes: u64,
    pub cancelling: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct Failure<I> {
    pub item: I,
    pub message: String,
}

/// Cheap to clone; all clones share the same state.
#[derive(Clone)]
pub struct Library<I> {
    dir: Arc<Path>,
    items: Arc<[(I, Vec<ModelFile>)]>,
    state: Arc<Mutex<State<I>>>,
}

struct State<I> {
    active: Option<Active<I>>,
    failure: Option<Failure<I>>,
}

struct Active<I> {
    item: I,
    received: u64,
    cancel: CancellationToken,
}

impl<I: Id> Library<I> {
    /// `dir` is created by the first download.
    pub fn new(dir: PathBuf, items: Vec<(I, Vec<ModelFile>)>) -> Self {
        Self {
            dir: dir.into(),
            items: items.into(),
            state: Arc::new(Mutex::new(State {
                active: None,
                failure: None,
            })),
        }
    }

    /// Read fresh from the disk. An unknown item is never installed.
    pub fn status(&self, item: I) -> Files {
        let files = self.files(item).unwrap_or_default();
        let installed = !files.is_empty() && files.iter().all(|f| self.is_installed(f));
        Files {
            bytes: files.iter().map(|f| f.bytes).sum(),
            installed,
            partial_bytes: if installed {
                0
            } else {
                files.iter().map(|f| self.received(f)).sum()
            },
        }
    }

    /// The files of an item in the order of the catalog, if all are installed.
    pub fn paths(&self, item: I) -> Option<Vec<PathBuf>> {
        let files = self.files(item).ok()?;
        let all = !files.is_empty() && files.iter().all(|f| self.is_installed(f));
        all.then(|| files.iter().map(|f| self.path(f)).collect())
    }

    pub fn progress(&self) -> Option<Progress<I>> {
        self.lock().active.as_ref().map(|a| Progress {
            item: a.item,
            received_bytes: a.received,
            cancelling: a.cancel.is_cancelled(),
        })
    }

    /// Why the last download ended early, until the next try.
    pub fn failure(&self) -> Option<Failure<I>> {
        self.lock().failure.clone()
    }

    /// `None` when Windows does not report it.
    pub fn free_bytes(&self) -> Option<u64> {
        // The folder is created by the first download; ask its nearest parent.
        let dir = self.dir.ancestors().find(|d| d.is_dir())?;
        free_disk_bytes(dir)
    }

    /// Starts in the background; follow it with `progress`.
    pub fn start_download(&self, item: I) -> Result<(), String> {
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
    pub fn delete(&self, item: I) -> Result<(), String> {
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
        item: I,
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

    /// How much of a file is here, whether complete or not.
    fn received(&self, file: &ModelFile) -> u64 {
        if self.is_installed(file) {
            file.bytes
        } else {
            fs::metadata(partial_path(&self.path(file))).map_or(0, |m| m.len())
        }
    }

    /// The final name is given only after the hash matched, so comparing the
    /// size is enough to notice a file that was changed later.
    fn is_installed(&self, file: &ModelFile) -> bool {
        fs::metadata(self.path(file)).is_ok_and(|m| m.is_file() && m.len() == file.bytes)
    }

    fn files(&self, item: I) -> Result<&[ModelFile], String> {
        let found = self.items.iter().find(|(id, _)| *id == item);
        Ok(&found.ok_or("This model is not available.")?.1)
    }

    fn path(&self, file: &ModelFile) -> PathBuf {
        self.dir.join(file.name)
    }

    fn lock(&self) -> MutexGuard<'_, State<I>> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

struct OnDrop<F: FnMut()>(F);

impl<F: FnMut()> Drop for OnDrop<F> {
    fn drop(&mut self) {
        (self.0)();
    }
}
