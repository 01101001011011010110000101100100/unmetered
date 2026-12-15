//! Local diagnostic log. Only this project's own messages are kept: text from
//! dependencies is dropped because it could contain file names or user content.
//! Callers must never pass audio, transcripts, dictated text or window titles.

use log::{LevelFilter, Log, Metadata, Record};
use std::{
    fs, io,
    io::Write,
    path::{Path, PathBuf},
    sync::{Mutex, PoisonError},
};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};

/// One current and one previous file are kept, so logs stay under about 1 MB.
const MAX_BYTES: u64 = 512 * 1024;
const OWN_PREFIX: &str = "unmetered";

pub struct FileLog {
    path: PathBuf,
    max_bytes: u64,
    state: Mutex<State>,
}

struct State {
    /// `None` only while the file is being rotated, or if that failed.
    file: Option<fs::File>,
    written: u64,
}

impl FileLog {
    pub fn open(dir: &Path, name: &str) -> io::Result<Self> {
        Self::with_limit(dir, name, MAX_BYTES)
    }

    fn with_limit(dir: &Path, name: &str, max_bytes: u64) -> io::Result<Self> {
        fs::create_dir_all(dir)?;
        let path = dir.join(format!("{name}.log"));
        let state = Mutex::new(State::open(&path)?);
        Ok(Self {
            path,
            max_bytes,
            state,
        })
    }

    /// Makes this the process-wide log and records panics by location only.
    pub fn install(self) -> Result<(), log::SetLoggerError> {
        log::set_boxed_logger(Box::new(self))?;
        log::set_max_level(LevelFilter::Info);
        let previous = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            // The panic message may quote user content, so leave it out.
            let place = info.location().map_or_else(
                || "unknown".into(),
                |l| format!("{}:{}", l.file(), l.line()),
            );
            log::error!(target: OWN_PREFIX, "panic at {place}");
            previous(info);
        }));
        Ok(())
    }

    fn write(&self, line: &str) -> io::Result<()> {
        let mut state = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        let full = state.written > 0 && state.written + line.len() as u64 > self.max_bytes;
        if full || state.file.is_none() {
            state.file = None; // Windows cannot rename over an open file
            if full {
                fs::rename(&self.path, self.path.with_extension("old.log"))?;
            }
            *state = State::open(&self.path)?;
        }
        if let Some(file) = &mut state.file {
            file.write_all(line.as_bytes())?;
            state.written += line.len() as u64;
        }
        Ok(())
    }
}

impl State {
    fn open(path: &Path) -> io::Result<Self> {
        let file = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)?;
        let written = file.metadata()?.len();
        Ok(Self {
            file: Some(file),
            written,
        })
    }
}

impl Log for FileLog {
    fn enabled(&self, metadata: &Metadata) -> bool {
        metadata.level() <= LevelFilter::Info && metadata.target().starts_with(OWN_PREFIX)
    }

    fn log(&self, record: &Record) {
        if !self.enabled(record.metadata()) {
            return;
        }
        let now = OffsetDateTime::now_utc()
            .replace_nanosecond(0)
            .ok()
            .and_then(|t| t.format(&Rfc3339).ok())
            .unwrap_or_default();
        // One record per line, whatever the message contains.
        let message = record.args().to_string().replace(['\r', '\n'], " ");
        let line = format!(
            "{now} {:<5} {} {message}\n",
            record.level(),
            record.target()
        );
        // A full disk must not take the app down.
        let _ = self.write(&line);
    }

    fn flush(&self) {}
}

#[cfg(test)]
mod tests {
    use super::*;
    use log::Level;

    fn emit(log: &FileLog, target: &str, level: Level, message: &str) {
        log.log(
            &Record::builder()
                .target(target)
                .level(level)
                .args(format_args!("{message}"))
                .build(),
        );
    }

    #[test]
    fn keeps_own_messages_on_one_line_and_drops_the_rest() {
        let dir = tempfile::tempdir().unwrap();
        let log = FileLog::open(dir.path(), "app").unwrap();
        emit(
            &log,
            "unmetered_transcribe",
            Level::Info,
            "started\r\nfake line",
        );
        emit(&log, "unmetered_transcribe", Level::Debug, "too detailed");
        emit(&log, "some_dependency", Level::Error, "C:/private/file.wav");
        let text = fs::read_to_string(dir.path().join("app.log")).unwrap();
        assert_eq!(text.lines().count(), 1);
        assert!(text.contains("started  fake line"));
        assert!(!text.contains("private"));
    }

    #[test]
    fn rotates_and_keeps_one_old_file() {
        let dir = tempfile::tempdir().unwrap();
        let log = FileLog::with_limit(dir.path(), "app", 200).unwrap();
        for i in 0..50 {
            emit(&log, "unmetered", Level::Info, &format!("message {i}"));
        }
        let files: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .map(|f| f.unwrap())
            .collect();
        assert_eq!(files.len(), 2);
        assert!(files.iter().all(|f| f.metadata().unwrap().len() <= 200));
        let current = fs::read_to_string(dir.path().join("app.log")).unwrap();
        assert!(current.contains("message 49"));
    }

    #[test]
    fn continues_an_existing_file() {
        let dir = tempfile::tempdir().unwrap();
        for message in ["first", "second"] {
            let log = FileLog::open(dir.path(), "app").unwrap();
            emit(&log, "unmetered", Level::Info, message);
        }
        let text = fs::read_to_string(dir.path().join("app.log")).unwrap();
        assert!(text.contains("first") && text.contains("second"));
    }
}
