//! A small JSON file for settings. Writes are atomic, and a file that cannot
//! be read is kept as a backup instead of being silently erased.

use serde::{Serialize, de::DeserializeOwned};
use std::{
    fs, io,
    io::Write,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
    time::{SystemTime, UNIX_EPOCH},
};

/// Settings are tiny; anything larger is damaged or not ours.
const MAX_BYTES: u64 = 1024 * 1024;

/// What a settings type must provide to be stored.
pub trait Document: Serialize + DeserializeOwned + Default + Clone + PartialEq {
    /// Rejects values this version cannot use, such as a newer format.
    fn validate(&self) -> Result<(), String>;
}

#[derive(Debug, PartialEq)]
pub enum Loaded {
    /// No file yet; defaults are in use.
    Fresh,
    Existing,
    /// The file was unusable. It was moved to this path and defaults are in use.
    Recovered(PathBuf),
}

pub struct Store<T> {
    path: PathBuf,
    value: Mutex<T>,
}

impl<T: Document> Store<T> {
    /// Fails only when the file exists but cannot be read or set aside, so that
    /// a later save can never destroy settings we were unable to look at.
    pub fn open(path: impl Into<PathBuf>) -> io::Result<(Self, Loaded)> {
        let path = path.into();
        let (value, loaded) = match read(&path) {
            Ok(value) => (value, Loaded::Existing),
            Err(ReadError::Missing) => (T::default(), Loaded::Fresh),
            Err(ReadError::Unusable) => {
                let backup = backup_path(&path);
                fs::rename(&path, &backup)?;
                (T::default(), Loaded::Recovered(backup))
            }
            Err(ReadError::Io(e)) => return Err(e),
        };
        let value = Mutex::new(value);
        Ok((Self { path, value }, loaded))
    }

    pub fn get(&self) -> T {
        self.lock().clone()
    }

    /// Applies a change and saves it. On failure the old value stays in effect.
    pub fn update(&self, change: impl FnOnce(&mut T)) -> io::Result<T> {
        let mut current = self.lock();
        let mut next = current.clone();
        change(&mut next);
        next.validate()
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, e))?;
        if next != *current {
            write_atomic(&self.path, &serde_json::to_vec_pretty(&next)?)?;
            *current = next.clone();
        }
        Ok(next)
    }

    fn lock(&self) -> MutexGuard<'_, T> {
        self.value.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

enum ReadError {
    Missing,
    Unusable,
    Io(io::Error),
}

fn read<T: Document>(path: &Path) -> Result<T, ReadError> {
    let meta = fs::metadata(path).map_err(|e| match e.kind() {
        io::ErrorKind::NotFound => ReadError::Missing,
        _ => ReadError::Io(e),
    })?;
    if !meta.is_file() || meta.len() > MAX_BYTES {
        return Err(ReadError::Unusable);
    }
    let bytes = fs::read(path).map_err(ReadError::Io)?;
    let value: T = serde_json::from_slice(&bytes).map_err(|_| ReadError::Unusable)?;
    value.validate().map_err(|_| ReadError::Unusable)?;
    Ok(value)
}

fn backup_path(path: &Path) -> PathBuf {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    path.with_extension(format!("unreadable-{stamp}.json"))
}

/// Replaces a file so that a crash leaves either the old or the new content.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let temp = path.with_extension("json.tmp");
    let mut file = fs::File::create(&temp)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    drop(file);
    fs::rename(&temp, path).inspect_err(|_| {
        let _ = fs::remove_file(&temp);
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
    #[serde(default)]
    struct Doc {
        version: u32,
        name: String,
    }
    impl Default for Doc {
        fn default() -> Self {
            Self {
                version: 1,
                name: "default".into(),
            }
        }
    }
    impl Document for Doc {
        fn validate(&self) -> Result<(), String> {
            if self.version == 1 {
                Ok(())
            } else {
                Err("unsupported version".into())
            }
        }
    }

    fn file(content: Option<&[u8]>) -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nested").join("settings.json");
        if let Some(c) = content {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, c).unwrap();
        }
        (dir, path)
    }

    #[test]
    fn missing_file_uses_defaults_and_writes_nothing() {
        let (_d, path) = file(None);
        let (store, loaded) = Store::<Doc>::open(&path).unwrap();
        assert_eq!(loaded, Loaded::Fresh);
        assert_eq!(store.get(), Doc::default());
        assert!(!path.exists());
    }

    #[test]
    fn changes_survive_reopening() {
        let (_d, path) = file(None);
        let (store, _) = Store::<Doc>::open(&path).unwrap();
        store
            .update(|d| d.name = "caf\u{e9} \u{1f399}".into())
            .unwrap();
        let (again, loaded) = Store::<Doc>::open(&path).unwrap();
        assert_eq!(loaded, Loaded::Existing);
        assert_eq!(again.get().name, "caf\u{e9} \u{1f399}");
        assert!(!path.with_extension("json.tmp").exists());
    }

    #[test]
    fn missing_fields_take_defaults_and_unknown_fields_are_accepted() {
        let (_d, path) = file(Some(br#"{"future": true}"#));
        let (store, loaded) = Store::<Doc>::open(&path).unwrap();
        assert_eq!(loaded, Loaded::Existing);
        assert_eq!(store.get(), Doc::default());
    }

    #[test]
    fn unusable_files_are_backed_up_not_erased() {
        let huge = vec![b' '; MAX_BYTES as usize + 1];
        let cases: [&[u8]; 4] = [
            b"",
            b"{\"version\":",
            br#"{"version": 2, "name": "newer"}"#,
            &huge,
        ];
        for content in cases {
            let (_d, path) = file(Some(content));
            let (store, loaded) = Store::<Doc>::open(&path).unwrap();
            let Loaded::Recovered(backup) = loaded else {
                panic!("expected a backup")
            };
            assert_eq!(fs::read(backup).unwrap(), content);
            assert_eq!(store.get(), Doc::default());
        }
    }

    #[test]
    fn invalid_or_unsaved_changes_do_not_take_effect() {
        let (_d, path) = file(None);
        let (store, _) = Store::<Doc>::open(&path).unwrap();
        assert!(store.update(|d| d.version = 9).is_err());
        assert_eq!(store.get(), Doc::default());

        fs::create_dir_all(&path).unwrap(); // a folder blocks the final rename
        assert!(store.update(|d| d.name = "x".into()).is_err());
        assert_eq!(store.get(), Doc::default());
    }
}
