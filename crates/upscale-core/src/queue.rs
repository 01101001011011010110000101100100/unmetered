//! Many images, one after the other. The list is saved after every image, so
//! that it can go on after a restart. Results never replace a file.

use crate::{
    engine::{
        Format, Live, MAX_FILE_BYTES, Options, copy, enlarge, message, remove, short_task,
        too_large,
    },
    models::ModelId,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs, io,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    thread,
    time::Instant,
};
use unmetered_desktop_core::{
    process::{Canceller, RunError},
    store::write_atomic,
};
use unmetered_upscale_protocol::{Failure, RESULT, Request};

const VERSION: u32 = 1;
pub const MAX_IMAGES: usize = 5000;
/// Far more than a full list needs.
const MAX_LIST_BYTES: u64 = 64 * 1024 * 1024;
/// Where results go unless the user chose a folder. Never searched for images,
/// so adding a folder again does not enlarge its results.
pub const RESULTS: &str = "Enlarged";
/// Of the images that the app reads.
pub const ENDINGS: [&str; 5] = ["png", "jpg", "jpeg", "webp", "bmp"];
/// Windows allows 255 for a name. This leaves room for what is added.
const MAX_NAME_CHARS: usize = 120;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Waiting,
    Running,
    Done,
    Failed,
}

/// What happens to every image that still waits.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Plan {
    pub model: ModelId,
    pub scale: u32,
    pub format: Format,
    /// `None` puts results next to each original, into a folder `RESULTS`.
    pub output: Option<PathBuf>,
}

impl Default for Plan {
    fn default() -> Self {
        Self {
            model: ModelId::Fast,
            scale: 4,
            format: Format::Png,
            output: None,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Item {
    id: u64,
    path: PathBuf,
    /// Where it was in the folder that the user added.
    inside: PathBuf,
    bytes: u64,
    status: Status,
    /// Why it failed.
    message: Option<String>,
    /// The result. Set shortly before the file gets this name.
    output: Option<PathBuf>,
}

/// One row for the window.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    pub id: u64,
    pub name: String,
    /// The folder it is in, as far as needed to tell images apart.
    pub folder: String,
    pub status: Status,
    pub message: Option<String>,
}

/// Everything about the queue except its rows.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    /// Changes whenever a row does.
    pub revision: u64,
    pub running: bool,
    pub waiting: usize,
    pub done: usize,
    pub failed: usize,
    pub current: Option<Current>,
    /// For everything that still waits. `None` until it can be told.
    pub seconds_left: Option<f32>,
    /// Why the queue stopped by itself.
    pub failure: Option<String>,
    pub model: ModelId,
    pub scale: u32,
    pub format: Format,
    /// The chosen folder, to show it.
    pub output: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Current {
    pub id: u64,
    pub name: String,
    #[serde(flatten)]
    pub live: Live,
}

#[derive(Serialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Added {
    pub images: usize,
    /// Files that are not images the app can read.
    pub others: usize,
    /// Images that already wait in the list.
    pub known: usize,
    /// More images than the list can hold were found.
    pub full: bool,
}

/// Cheap to clone; all clones share the same state.
#[derive(Clone)]
pub struct Queue(Arc<Inner>);

struct Inner {
    list: PathBuf,
    /// For results that are not complete yet.
    work: PathBuf,
    engine: PathBuf,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    items: Vec<Item>,
    plan: Plan,
    revision: u64,
    last_id: u64,
    running: Option<Arc<Canceller>>,
    live: Live,
    /// Time and size of the images since the start, for guessing the rest.
    seconds: f32,
    bytes: u64,
    failure: Option<String>,
}

/// The list on the disk.
#[derive(Serialize, Deserialize)]
struct Saved {
    version: u32,
    plan: Plan,
    items: Vec<Item>,
}

/// Why an image has no result.
enum Problem {
    /// Only this image; the next one can work.
    Image(String),
    /// The next images would fail as well.
    All(String),
    Stopped,
}

impl Queue {
    /// Loads the list of an earlier run. Nothing starts by itself.
    pub fn open(list: PathBuf, work: PathBuf, engine: PathBuf) -> Self {
        remove(&work);
        let mut state = State::default();
        match load(&list) {
            Ok(Some(saved)) => {
                state.plan = saved.plan;
                state.items = saved.items;
            }
            Ok(None) => (),
            Err(e) => {
                log::warn!(
                    "the saved queue was unreadable ({:?}); kept a backup",
                    e.kind()
                );
                let _ = fs::rename(&list, list.with_extension("unreadable.json"));
            }
        }
        let State { items, plan, .. } = &mut state;
        for item in items.iter_mut() {
            recover(item, plan);
        }
        state.last_id = items.iter().map(|i| i.id).max().unwrap_or(0);
        Self(Arc::new(Inner {
            list,
            work,
            engine,
            state: Mutex::new(state),
        }))
    }

    pub fn snapshot(&self) -> Snapshot {
        let state = self.0.lock();
        let count = |status| state.items.iter().filter(|i| i.status == status).count();
        let current = state.items.iter().find(|i| i.status == Status::Running);
        let left: u64 = state
            .items
            .iter()
            .map(|i| match i.status {
                Status::Waiting => i.bytes as f32,
                Status::Running => i.bytes as f32 * (1.0 - state.live.progress.unwrap_or(0.0)),
                _ => 0.0,
            } as u64)
            .sum();
        Snapshot {
            revision: state.revision,
            running: state.running.is_some(),
            waiting: count(Status::Waiting),
            done: count(Status::Done),
            failed: count(Status::Failed),
            seconds_left: (current.is_some() && state.bytes > 0)
                .then(|| state.seconds / state.bytes as f32 * left as f32),
            current: current.map(|item| Current {
                id: item.id,
                name: item.name(),
                live: state.live.clone(),
            }),
            failure: state.failure.clone(),
            model: state.plan.model,
            scale: state.plan.scale,
            format: state.plan.format,
            output: state
                .plan
                .output
                .as_ref()
                .map(|p| p.to_string_lossy().into_owned()),
        }
    }

    pub fn rows(&self) -> Vec<Row> {
        self.0.lock().items.iter().map(Item::row).collect()
    }

    pub fn is_empty(&self) -> bool {
        self.0.lock().items.is_empty()
    }

    pub fn is_running(&self) -> bool {
        self.0.lock().running.is_some()
    }

    /// Images, and folders with everything inside them. Allowed at any time.
    pub fn add(&self, paths: &[PathBuf]) -> Result<Added, String> {
        let mut found = Found::default();
        for path in paths {
            if path.is_dir() {
                let name = path.file_name().map(PathBuf::from).unwrap_or_default();
                found.search(path, &name);
            } else {
                found.file(path, Path::new(""));
            }
        }
        let mut state = self.0.lock();
        let mut waiting: HashSet<PathBuf> = state
            .items
            .iter()
            .filter(|i| matches!(i.status, Status::Waiting | Status::Running))
            .map(|i| i.path.clone())
            .collect();
        let mut added = Added {
            others: found.others,
            full: found.full,
            ..Added::default()
        };
        for (path, inside, bytes) in found.images {
            if !waiting.insert(path.clone()) {
                added.known += 1;
                continue;
            }
            if state.items.len() >= MAX_IMAGES {
                added.full = true;
                break;
            }
            state.last_id += 1;
            let id = state.last_id;
            state.items.push(Item {
                id,
                path,
                inside,
                bytes,
                status: Status::Waiting,
                message: None,
                output: None,
            });
            added.images += 1;
        }
        if added.images > 0 {
            self.0.save(&mut state)?;
        }
        Ok(added)
    }

    /// Applies to the images that still wait.
    pub fn set_plan(&self, change: impl FnOnce(&mut Plan)) -> Result<(), String> {
        let mut state = self.0.lock();
        if state.running.is_some() {
            return Err("Pause the queue first.".into());
        }
        change(&mut state.plan);
        self.0.save(&mut state)
    }

    pub fn plan(&self) -> Plan {
        self.0.lock().plan.clone()
    }

    /// Starts in the background. `options` must fit `plan`.
    pub fn start(&self, options: Options) -> Result<(), String> {
        let mut state = self.0.lock();
        if state.running.is_some() {
            return Ok(());
        }
        if !state.items.iter().any(|i| i.status == Status::Waiting) {
            return Err("There is nothing to do. Add images first.".into());
        }
        let canceller = Arc::new(Canceller::default());
        state.running = Some(canceller.clone());
        state.failure = None;
        (state.seconds, state.bytes) = (0.0, 0);
        drop(state);
        let inner = self.0.clone();
        thread::spawn(move || inner.work(&options, &canceller));
        Ok(())
    }

    /// The current image starts again later.
    pub fn pause(&self) {
        if let Some(canceller) = &self.0.lock().running {
            canceller.cancel();
        }
    }

    /// Everything that failed waits again.
    pub fn retry(&self) -> Result<(), String> {
        let mut state = self.0.lock();
        for item in &mut state.items {
            if item.status == Status::Failed {
                item.status = Status::Waiting;
                item.message = None;
            }
        }
        self.0.save(&mut state)
    }

    /// Never deletes an image or a result, only rows.
    pub fn remove(&self, id: u64) -> Result<(), String> {
        let mut state = self.0.lock();
        state
            .items
            .retain(|i| i.id != id || i.status == Status::Running);
        self.0.save(&mut state)
    }

    /// Removes the finished rows, or all of them.
    pub fn clear(&self, all: bool) -> Result<(), String> {
        let mut state = self.0.lock();
        state.items.retain(|i| match i.status {
            Status::Running => true,
            Status::Done => false,
            Status::Waiting | Status::Failed => !all,
        });
        if all {
            state.failure = None;
        }
        self.0.save(&mut state)
    }

    /// The folder with the result of a row.
    pub fn result_folder(&self, id: u64) -> Option<PathBuf> {
        let state = self.0.lock();
        let item = state.items.iter().find(|i| i.id == id)?;
        let output = item.output.as_ref().filter(|_| item.status == Status::Done);
        output?.parent().map(Path::to_path_buf)
    }

    /// Stops the work and deletes unfinished results.
    pub fn close(&self) {
        self.pause();
        remove(&self.0.work);
    }
}

impl Item {
    fn name(&self) -> String {
        let name = self.path.file_name().unwrap_or_default();
        name.to_string_lossy().into_owned()
    }

    fn row(&self) -> Row {
        let parent = self.path.parent().and_then(Path::file_name);
        let folder = if self.inside.as_os_str().is_empty() {
            parent.map(PathBuf::from).unwrap_or_default()
        } else {
            self.inside.clone()
        };
        Row {
            id: self.id,
            name: self.name(),
            folder: folder.to_string_lossy().into_owned(),
            status: self.status,
            message: self.message.clone(),
        }
    }

    /// Where the result goes.
    fn target(&self, plan: &Plan) -> PathBuf {
        match &plan.output {
            Some(folder) => folder.join(&self.inside),
            None => self.path.parent().unwrap_or(Path::new("")).join(RESULTS),
        }
    }

    /// The name of a result until it is complete.
    fn part(&self) -> String {
        format!("unmetered-{}.part", self.id)
    }
}

/// After a crash in the last moments of an image: its result is either there
/// under its final name, or incomplete.
fn recover(item: &mut Item, plan: &Plan) {
    if matches!(item.status, Status::Done | Status::Failed) {
        return;
    }
    item.status = Status::Waiting;
    let part = item.target(plan).join(item.part());
    let complete = item.output.as_ref().is_some_and(|o| o.is_file()) && !part.exists();
    if complete {
        item.status = Status::Done;
    } else {
        item.output = None;
        let _ = fs::remove_file(part); // usually there is none
    }
}

fn load(list: &Path) -> io::Result<Option<Saved>> {
    let about = match fs::metadata(list) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        about => about?,
    };
    if about.len() > MAX_LIST_BYTES {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let saved: Saved = serde_json::from_slice(&fs::read(list)?)?;
    if saved.version != VERSION || !matches!(saved.plan.scale, 2 | 4) {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(Some(saved))
}

/// What is in the files and folders that the user added.
#[derive(Default)]
struct Found {
    /// Path, place inside the added folder, and size.
    images: Vec<(PathBuf, PathBuf, u64)>,
    others: usize,
    full: bool,
}

impl Found {
    fn file(&mut self, path: &Path, inside: &Path) {
        let ending = path.extension().unwrap_or_default().to_ascii_lowercase();
        if !ENDINGS.iter().any(|e| ending == *e) {
            self.others += 1;
        } else if self.images.len() >= MAX_IMAGES {
            self.full = true;
        } else {
            let bytes = fs::metadata(path).map_or(0, |m| m.len());
            self.images.push((path.into(), inside.into(), bytes));
        }
    }

    /// Does not follow links, which could lead in circles.
    fn search(&mut self, dir: &Path, inside: &Path) {
        let Ok(entries) = fs::read_dir(dir) else {
            log::warn!("a folder could not be read");
            return;
        };
        let mut entries: Vec<_> = entries.flatten().collect();
        entries.sort_by_key(|e| e.file_name().to_ascii_lowercase());
        let (dirs, files): (Vec<_>, Vec<_>) = entries
            .into_iter()
            .filter_map(|e| Some((e.file_type().ok()?, e)))
            .filter(|(kind, _)| kind.is_dir() || kind.is_file())
            .partition(|(kind, _)| kind.is_dir());
        for (_, file) in files {
            self.file(&file.path(), inside);
        }
        for (_, dir) in dirs {
            if self.full {
                return;
            }
            if dir.file_name() != RESULTS {
                self.search(&dir.path(), &inside.join(dir.file_name()));
            }
        }
    }
}

impl Inner {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Also tells the window that rows changed.
    fn save(&self, state: &mut State) -> Result<(), String> {
        state.revision += 1;
        let saved = Saved {
            version: VERSION,
            plan: state.plan.clone(),
            items: state.items.clone(),
        };
        serde_json::to_vec(&saved)
            .map_err(io::Error::from)
            .and_then(|json| write_atomic(&self.list, &json))
            .map_err(|e| {
                log::error!("saving the queue failed: {:?}", e.kind());
                "The list could not be saved. Check that the disk is not full.".into()
            })
    }

    fn work(&self, options: &Options, canceller: &Canceller) {
        loop {
            let (item, plan) = {
                let mut state = self.lock();
                let next = state.items.iter().position(|i| i.status == Status::Waiting);
                let next = next.filter(|_| !canceller.is_cancelled() && state.failure.is_none());
                let Some(next) = next else {
                    state.running = None;
                    state.revision += 1;
                    return;
                };
                state.live = Live::default();
                state.revision += 1;
                state.items[next].status = Status::Running;
                (state.items[next].clone(), state.plan.clone())
            };
            let start = Instant::now();
            let folder = self.work.join(item.id.to_string());
            let done = self.enlarge(&item, &plan, &folder, options, canceller);
            remove(&folder);

            let mut state = self.lock();
            let mut failure = None;
            if let Some(item) = state.items.iter_mut().find(|i| i.id == item.id) {
                (item.status, item.message) = match done {
                    Ok(()) => (Status::Done, None),
                    Err(Problem::Image(message)) => (Status::Failed, Some(message)),
                    Err(Problem::All(message)) => {
                        failure = Some(message);
                        (Status::Waiting, None)
                    }
                    Err(Problem::Stopped) => (Status::Waiting, None),
                };
                if item.status != Status::Done {
                    item.output = None;
                }
            }
            state.failure = failure;
            state.seconds += start.elapsed().as_secs_f32();
            state.bytes += item.bytes;
            if let Err(message) = self.save(&mut state) {
                state.failure.get_or_insert(message);
            }
        }
    }

    fn enlarge(
        &self,
        item: &Item,
        plan: &Plan,
        folder: &Path,
        options: &Options,
        canceller: &Canceller,
    ) -> Result<(), Problem> {
        match fs::metadata(&item.path) {
            Ok(about) if about.is_file() && about.len() <= MAX_FILE_BYTES => (),
            Ok(about) if about.is_file() => return Err(Problem::Image(too_large())),
            _ => {
                return Err(Problem::Image(
                    "This file could not be opened. Check that it still exists.".into(),
                ));
            }
        }
        let on_change = |live: &Live| self.lock().live = live.clone();
        enlarge(
            &self.engine,
            &item.path,
            folder,
            options,
            false,
            canceller,
            on_change,
        )
        .map_err(|e| {
            if e == RunError::Cancelled {
                return Problem::Stopped;
            }
            log::error!("enlarging failed: {e:?}");
            match e {
                RunError::NotStarted | RunError::Failed(Failure::Disk | Failure::Model) => {
                    Problem::All(message(e))
                }
                _ => Problem::Image(message(e)),
            }
        })?;

        let target = item.target(plan);
        let part = target.join(item.part());
        self.keep(item, plan, &folder.join(RESULT), &target, &part)
            .inspect_err(|_| {
                let _ = fs::remove_file(&part);
            })
    }

    /// Puts a result where it belongs, under a name that is still free.
    fn keep(
        &self,
        item: &Item,
        plan: &Plan,
        result: &Path,
        target: &Path,
        part: &Path,
    ) -> Result<(), Problem> {
        let failed = |e: io::Error| {
            log::error!("saving a result failed: {:?}", e.kind());
            let full = matches!(
                e.kind(),
                io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded
            );
            if full {
                Problem::All("The disk is full. Make some room, then continue.".into())
            } else if plan.output.is_some() {
                Problem::All(
                    "Results cannot be saved in the chosen folder. Choose another one, then continue."
                        .into(),
                )
            } else {
                Problem::Image(
                    "The result could not be saved next to this image. Choose a folder for the results, then try again."
                        .into(),
                )
            }
        };
        fs::create_dir_all(target).map_err(failed)?;
        match plan.format {
            Format::Png => copy(result, part).map_err(failed)?,
            Format::Jpeg => {
                let request = Request::Jpeg {
                    image: result.into(),
                    output: part.into(),
                };
                short_task(&self.engine, &request).map_err(|e| match e {
                    RunError::Failed(Failure::Disk) => failed(io::ErrorKind::Other.into()),
                    e => {
                        log::error!("saving as JPEG failed: {e:?}");
                        Problem::Image("The JPEG could not be made. Choose PNG instead.".into())
                    }
                })?;
            }
        }
        let name = free_name(target, &item.path, plan);
        {
            // From here on, a crash cannot make this image be done twice.
            let mut state = self.lock();
            if let Some(item) = state.items.iter_mut().find(|i| i.id == item.id) {
                item.output = Some(name.clone());
            }
            self.save(&mut state).map_err(Problem::All)?;
        }
        fs::rename(part, name).map_err(failed)
    }
}

/// Such as "cat 4x.png", or "cat 4x (2).png" if that exists.
fn free_name(target: &Path, original: &Path, plan: &Plan) -> PathBuf {
    let stem = original.file_stem().unwrap_or_default().to_string_lossy();
    let stem: String = stem.chars().take(MAX_NAME_CHARS).collect();
    let ending = match plan.format {
        Format::Png => "png",
        Format::Jpeg => "jpg",
    };
    let scale = plan.scale;
    let mut path = target.join(format!("{stem} {scale}x.{ending}"));
    let mut number = 2;
    while path.exists() {
        path = target.join(format!("{stem} {scale}x ({number}).{ending}"));
        number += 1;
    }
    path
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::tests::{options, png, stand_in};
    use std::time::Duration;

    struct Setup {
        dir: tempfile::TempDir,
    }

    impl Setup {
        fn new() -> Self {
            Self {
                dir: tempfile::tempdir().unwrap(),
            }
        }

        fn path(&self, name: &str) -> PathBuf {
            self.dir.path().join(name)
        }

        fn image(&self, name: &str, width: u32) -> PathBuf {
            let path = self.path(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, png(width)).unwrap();
            path
        }

        /// Like starting the app.
        fn open(&self) -> Queue {
            Queue::open(self.path("queue.json"), self.path("work"), stand_in())
        }

        fn names(&self, folder: &str) -> Vec<String> {
            let Ok(entries) = fs::read_dir(self.path(folder)) else {
                return Vec::new();
            };
            let name = |e: io::Result<fs::DirEntry>| e.unwrap().file_name().into_string().unwrap();
            let mut names: Vec<_> = entries.map(name).collect();
            names.sort();
            names
        }
    }

    fn wait(queue: &Queue, until: impl Fn(&Snapshot) -> bool) -> Snapshot {
        for _ in 0..3000 {
            let now = queue.snapshot();
            if until(&now) {
                return now;
            }
            thread::sleep(Duration::from_millis(20));
        }
        panic!("took too long: {:?}", queue.snapshot());
    }

    fn finish(queue: &Queue) -> Snapshot {
        queue.start(options()).unwrap();
        wait(queue, |s| !s.running)
    }

    fn counts(s: &Snapshot) -> (usize, usize, usize) {
        (s.waiting, s.done, s.failed)
    }

    #[test]
    fn a_folder_is_done_without_replacing_anything() {
        let setup = Setup::new();
        let first = setup.image("in/cat.png", 16);
        setup.image("in/deep/cat.PNG", 16);
        setup.image("in/Enlarged/old 4x.png", 16);
        setup.image("in/Enlarged/cat 4x.png", 17);
        fs::write(setup.path("in/notes.txt"), "text").unwrap();
        fs::write(setup.path("in/broken.jpg"), "no image").unwrap();
        let queue = setup.open();
        let added = queue.add(&[setup.path("in"), first.clone()]).unwrap();
        let expected = Added {
            images: 3,
            others: 1,
            known: 1,
            full: false,
        };
        assert_eq!(added, expected);

        let now = finish(&queue);
        assert_eq!(counts(&now), (0, 2, 1));
        assert!(now.failure.is_none());
        let rows = queue.rows();
        let broken = rows.iter().find(|r| r.name == "broken.jpg").unwrap();
        assert!(broken.message.as_ref().unwrap().contains("damaged"));
        assert_eq!(
            setup.names("in/Enlarged"),
            ["cat 4x (2).png", "cat 4x.png", "old 4x.png"]
        );
        assert_eq!(setup.names("in/deep/Enlarged"), ["cat 4x.png"]);
        assert_eq!(
            fs::read(setup.path("in/Enlarged/cat 4x.png")).unwrap(),
            png(17)
        );
        assert_eq!(fs::read(first).unwrap(), png(16));
        let done = rows.iter().find(|r| r.status == Status::Done).unwrap();
        assert_eq!(
            queue.result_folder(done.id).unwrap(),
            setup.path("in/Enlarged")
        );
        assert!(queue.result_folder(broken.id).is_none());
        assert!(setup.names("work").is_empty());

        // The broken image is repaired.
        setup.image("in/broken.jpg", 16);
        queue.retry().unwrap();
        assert_eq!(counts(&finish(&queue)), (0, 3, 0));
        queue.clear(false).unwrap();
        assert!(queue.rows().is_empty());
        assert_eq!(setup.names("in/Enlarged").len(), 4);
    }

    #[test]
    fn a_chosen_folder_keeps_the_order_of_subfolders() {
        let setup = Setup::new();
        setup.image("in/a.png", 16);
        setup.image("in/deep/b.png", 16);
        let single = setup.image("other/c.png", 16);
        let queue = setup.open();
        queue
            .set_plan(|p| {
                p.output = Some(setup.path("out"));
                p.format = Format::Jpeg;
            })
            .unwrap();
        queue.add(&[setup.path("in"), single]).unwrap();
        assert_eq!(counts(&finish(&queue)), (0, 3, 0));
        assert_eq!(setup.names("out"), ["c 4x.jpg", "in"]);
        assert_eq!(setup.names("out/in"), ["a 4x.jpg", "deep"]);
        assert_eq!(setup.names("out/in/deep"), ["b 4x.jpg"]);
    }

    #[test]
    fn pausing_and_a_restart_lose_nothing() {
        let setup = Setup::new();
        for (name, width) in [("a", 16), ("b", 13), ("c", 16)] {
            setup.image(&format!("in/{name}.png"), width); // b never ends
        }
        let queue = setup.open();
        queue.add(&[setup.path("in")]).unwrap();
        queue.start(options()).unwrap();
        let at_b = |s: &Snapshot| {
            let current = s.current.as_ref();
            current.is_some_and(|c| c.name == "b.png" && c.live.progress.is_some())
        };
        let now = wait(&queue, at_b);
        assert_eq!(counts(&now), (1, 1, 0));
        assert!(now.seconds_left.is_some());
        assert!(queue.set_plan(|p| p.scale = 2).is_err());
        queue.pause();
        assert_eq!(counts(&wait(&queue, |s| !s.running)), (2, 1, 0));

        // The app ends while an image is in work.
        queue.start(options()).unwrap();
        wait(&queue, at_b);
        let again = setup.open();
        queue.pause();
        wait(&queue, |s| !s.running);
        let now = again.snapshot();
        assert!(!now.running && counts(&now) == (2, 1, 0));
        setup.image("in/b.png", 16);
        assert_eq!(counts(&finish(&again)), (0, 3, 0));
        assert_eq!(
            setup.names("in/Enlarged"),
            ["a 4x.png", "b 4x.png", "c 4x.png"]
        );
    }

    #[test]
    fn an_end_in_the_last_moment_is_understood() {
        let setup = Setup::new();
        setup.image("in/a.png", 16);
        setup.image("in/b.png", 16);
        let queue = setup.open();
        queue.add(&[setup.path("in")]).unwrap();
        // Both had their final name written down. Only a got it.
        let folder = setup.path("in/Enlarged");
        fs::create_dir_all(&folder).unwrap();
        {
            let mut state = queue.0.lock();
            for item in &mut state.items {
                item.output = Some(free_name(&folder, &item.path, &Plan::default()));
                item.status = Status::Running;
            }
            queue.0.save(&mut state).unwrap();
        }
        fs::write(folder.join("a 4x.png"), "result").unwrap();
        fs::write(folder.join("unmetered-2.part"), "half").unwrap();
        let queue = setup.open();
        assert_eq!(counts(&queue.snapshot()), (1, 1, 0));
        assert_eq!(setup.names("in/Enlarged"), ["a 4x.png"]);
        assert_eq!(counts(&finish(&queue)), (0, 2, 0));
        assert_eq!(setup.names("in/Enlarged"), ["a 4x.png", "b 4x.png"]);
    }

    #[test]
    fn a_problem_of_all_images_stops_the_queue() {
        let setup = Setup::new();
        let images = [setup.image("a.png", 16), setup.image("b.png", 16)];
        // A file is where the folder should be.
        fs::write(setup.path("out"), "").unwrap();
        let queue = setup.open();
        queue
            .set_plan(|p| p.output = Some(setup.path("out")))
            .unwrap();
        queue.add(&images).unwrap();
        let now = finish(&queue);
        assert_eq!(counts(&now), (2, 0, 0));
        assert!(now.failure.unwrap().contains("folder"));
        queue.set_plan(|p| p.output = None).unwrap();
        assert_eq!(counts(&finish(&queue)), (0, 2, 0));

        queue.add(&images).unwrap();
        let mut options = options();
        options.file = setup.path("missing");
        queue.start(options).unwrap();
        let now = wait(&queue, |s| !s.running);
        assert!(now.failure.unwrap().contains("model"));
        assert_eq!(now.waiting, 2);
    }

    #[test]
    fn five_hundred_images_with_broken_ones() {
        let setup = Setup::new();
        let broken = |i: usize| i.is_multiple_of(50);
        for i in 0..500 {
            let path = setup.image(&format!("in/{}/{i}.png", i % 7), 16);
            if broken(i) {
                fs::write(path, "no image").unwrap();
            }
        }
        let queue = setup.open();
        assert_eq!(queue.add(&[setup.path("in")]).unwrap().images, 500);
        queue.start(options()).unwrap();
        wait(&queue, |s| s.done > 100);
        queue.pause();
        wait(&queue, |s| !s.running);
        drop(queue);

        let queue = setup.open();
        assert_eq!(counts(&finish(&queue)), (0, 490, 10));
        for i in 0..500 {
            let result = setup.path(&format!("in/{}/Enlarged/{i} 4x.png", i % 7));
            assert_eq!(result.is_file(), !broken(i), "{i}");
        }
        let results: usize = (0..7)
            .map(|d| setup.names(&format!("in/{d}/Enlarged")).len())
            .sum();
        assert_eq!(results, 490);
    }

    #[test]
    fn an_unreadable_list_is_kept_aside() {
        let setup = Setup::new();
        fs::write(setup.path("queue.json"), "{").unwrap();
        assert!(setup.open().rows().is_empty());
        assert!(setup.path("queue.unreadable.json").exists());
    }
}
