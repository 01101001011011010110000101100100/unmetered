//! Downloads one known file over HTTPS. The size and SHA-256 are fixed in
//! advance, and the file gets its final name only after both match. Until then
//! it is kept as `<name>.partial`, so an interrupted download can continue.

use crate::hardware::free_disk_bytes;
use reqwest::{
    Client, Response,
    header::{CONTENT_RANGE, RANGE},
};
use sha2::{Digest, Sha256};
use std::{
    fmt, fs, io,
    io::{Read, Seek, Write},
    path::{Path, PathBuf},
    time::Duration,
};
pub use tokio_util::sync::CancellationToken;

/// Attempts in a row that bring no new data before giving up.
const MAX_STALLED: u32 = 4;
/// Also ends a download that keeps restarting.
const MAX_ATTEMPTS: u32 = 30;
const RETRY_DELAY: Duration = Duration::from_millis(if cfg!(test) { 5 } else { 1000 });
/// Left free so that a download never fills the drive completely.
const SPARE_BYTES: u64 = 200 * 1000 * 1000;

pub struct Source<'a> {
    pub url: &'a str,
    pub bytes: u64,
    /// Lowercase hex.
    pub sha256: &'a str,
}

/// `Display` gives plain text for the user.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum DownloadError {
    Cancelled,
    Offline,
    Interrupted,
    Server(u16),
    /// Not the expected file. What was received has been deleted.
    Mismatch,
    DiskFull,
    Disk(io::ErrorKind),
}

impl DownloadError {
    fn is_temporary(self) -> bool {
        matches!(
            self,
            Self::Offline | Self::Interrupted | Self::Server(408 | 429 | 500..)
        )
    }
}

impl fmt::Display for DownloadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Cancelled => "The download was cancelled.",
            Self::Offline => {
                "The download server could not be reached. Check your internet connection."
            }
            Self::Interrupted => "The connection was lost. You can continue where it stopped.",
            Self::Server(code) => {
                return write!(
                    f,
                    "The download server returned error {code}. Try again later."
                );
            }
            Self::Mismatch => {
                "The downloaded file did not match the original, so it was deleted. Try again."
            }
            Self::DiskFull => "There is not enough free space on this drive.",
            Self::Disk(_) => "The file could not be saved on this PC.",
        })
    }
}

impl From<io::Error> for DownloadError {
    fn from(e: io::Error) -> Self {
        match e.kind() {
            io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded => Self::DiskFull,
            kind => Self::Disk(kind),
        }
    }
}

pub fn partial_path(dest: &Path) -> PathBuf {
    let mut name = dest.as_os_str().to_owned();
    name.push(".partial");
    name.into()
}

/// Blocks until done, so call it from its own thread. `progress` receives the
/// total bytes on disk after every piece, so it must be quick. Cancelling deletes the partial file; losing the
/// connection keeps it for the next call.
pub fn download(
    source: &Source,
    dest: &Path,
    cancel: &CancellationToken,
    mut progress: impl FnMut(u64),
) -> Result<(), DownloadError> {
    let partial = partial_path(dest);
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    let result = runtime.block_on(fetch(source, &partial, cancel, &mut progress));
    // A name lookup may still be running; do not wait for it.
    runtime.shutdown_background();
    if let Err(DownloadError::Cancelled | DownloadError::Mismatch) = result {
        let _ = fs::remove_file(&partial);
    }
    result?;
    Ok(fs::rename(&partial, dest)?)
}

async fn fetch(
    source: &Source<'_>,
    partial: &Path,
    cancel: &CancellationToken,
    progress: &mut impl FnMut(u64),
) -> Result<(), DownloadError> {
    let client = client(source.url)?;
    let dir = partial.parent().unwrap_or(Path::new("."));
    fs::create_dir_all(dir)?;
    let mut part = Part::open(partial, source.bytes, cancel)?;
    let missing = source.bytes - part.len;
    if missing > 0 && free_disk_bytes(dir).is_some_and(|free| free < missing + SPARE_BYTES) {
        return Err(DownloadError::DiskFull);
    }
    progress(part.len);

    let mut received_any = false;
    let mut stalled = 0;
    let mut attempts = 0;
    while part.len < source.bytes {
        let before = part.len;
        let result = cancel
            .run_until_cancelled(receive(&client, source, &mut part, progress))
            .await
            .unwrap_or(Err(DownloadError::Cancelled));
        let Err(error) = result else { break };
        attempts += 1;
        if part.len > before {
            received_any = true;
            stalled = 0;
        }
        stalled += 1;
        // With no connection from the start, say so at once.
        let never_connected = error == DownloadError::Offline && !received_any;
        if !error.is_temporary()
            || never_connected
            || stalled > MAX_STALLED
            || attempts >= MAX_ATTEMPTS
        {
            return Err(error);
        }
        let pause = tokio::time::sleep(RETRY_DELAY * (1 << (stalled - 1)));
        if cancel.run_until_cancelled(pause).await.is_none() {
            return Err(DownloadError::Cancelled);
        }
    }
    progress(part.len);
    if part.finish()? != source.sha256 {
        return Err(DownloadError::Mismatch);
    }
    Ok(())
}

fn client(url: &str) -> Result<Client, DownloadError> {
    // Tests use a server on this PC. Release builds accept HTTPS only.
    let local_test = cfg!(debug_assertions) && url.starts_with("http://127.0.0.1:");
    let builder = Client::builder()
        .user_agent("unmetered-desktop")
        .referer(false)
        .https_only(!local_test)
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(30));
    let builder = if local_test {
        builder.no_proxy()
    } else {
        builder
    };
    builder.build().map_err(|_| DownloadError::Offline)
}

/// One request. Adds to `part` until the file is complete or an error occurs.
async fn receive(
    client: &Client,
    source: &Source<'_>,
    part: &mut Part,
    progress: &mut impl FnMut(u64),
) -> Result<(), DownloadError> {
    let mut request = client.get(source.url);
    if part.len > 0 {
        request = request.header(RANGE, format!("bytes={}-", part.len));
    }
    let mut response = request.send().await.map_err(network_error)?;
    let resumes = match response.status().as_u16() {
        206 if continues_at(&response, part.len, source.bytes) => true,
        200 => false,
        // The server cannot continue from here: start over on the next try.
        206 | 416 => {
            part.restart()?;
            return Err(DownloadError::Interrupted);
        }
        code => return Err(DownloadError::Server(code)),
    };
    let expected = source.bytes - if resumes { part.len } else { 0 };
    if response.content_length().is_some_and(|n| n != expected) {
        return Err(DownloadError::Mismatch);
    }
    if !resumes {
        part.restart()?;
    }

    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        if part.len + chunk.len() as u64 > source.bytes {
            return Err(DownloadError::Mismatch);
        }
        part.write(&chunk)?;
        progress(part.len);
    }
    if part.len < source.bytes {
        return Err(DownloadError::Interrupted);
    }
    Ok(())
}

fn continues_at(response: &Response, start: u64, total: u64) -> bool {
    let expected = format!("bytes {start}-{}/{total}", total - 1);
    response
        .headers()
        .get(CONTENT_RANGE)
        .is_some_and(|value| value.as_bytes() == expected.as_bytes())
}

fn network_error(e: reqwest::Error) -> DownloadError {
    if e.is_connect() {
        DownloadError::Offline
    } else {
        DownloadError::Interrupted
    }
}

/// The partial file together with the hash of everything in it.
struct Part {
    file: fs::File,
    hasher: Sha256,
    len: u64,
}

impl Part {
    /// Reads back what an earlier download left, so the hash covers it too.
    fn open(path: &Path, max: u64, cancel: &CancellationToken) -> Result<Self, DownloadError> {
        let file = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(path)?;
        let oversized = file.metadata()?.len() > max;
        let mut part = Self {
            file,
            hasher: Sha256::new(),
            len: 0,
        };
        if oversized {
            part.restart()?;
        }
        let mut buffer = vec![0; 1024 * 1024];
        loop {
            if cancel.is_cancelled() {
                return Err(DownloadError::Cancelled);
            }
            let n = part.file.read(&mut buffer)?;
            if n == 0 {
                return Ok(part);
            }
            part.hasher.update(&buffer[..n]);
            part.len += n as u64;
        }
    }

    fn write(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.file.write_all(bytes)?;
        self.hasher.update(bytes);
        self.len += bytes.len() as u64;
        Ok(())
    }

    fn restart(&mut self) -> io::Result<()> {
        self.file.set_len(0)?;
        self.file.rewind()?;
        self.hasher = Sha256::new();
        self.len = 0;
        Ok(())
    }

    /// Makes sure the data is on disk and returns its hash.
    fn finish(self) -> io::Result<String> {
        self.file.sync_all()?;
        let hash = self.hasher.finalize();
        Ok(hash.iter().map(|byte| format!("{byte:02x}")).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader},
        net::TcpListener,
        sync::{Arc, Mutex},
        thread,
    };

    fn content() -> Vec<u8> {
        (0..300_000u32).map(|i| (i * 7 % 251) as u8).collect()
    }

    fn sha(bytes: &[u8]) -> String {
        let hash = Sha256::digest(bytes);
        hash.iter().map(|b| format!("{b:02x}")).collect()
    }

    /// Answers each connection with the next scripted reply, and records the
    /// Range header of every request.
    struct Server {
        url: String,
        ranges: Arc<Mutex<Vec<Option<String>>>>,
    }

    type Reply = Box<dyn Fn(Option<u64>) -> Vec<u8> + Send>;

    fn serve(replies: Vec<Reply>) -> Server {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/file", listener.local_addr().unwrap());
        let ranges = Arc::new(Mutex::new(Vec::new()));
        let seen = ranges.clone();
        thread::spawn(move || {
            for reply in replies {
                let (mut stream, _) = listener.accept().unwrap();
                let mut range = None;
                for line in BufReader::new(&stream).lines() {
                    let line = line.unwrap().to_ascii_lowercase();
                    if line.is_empty() {
                        break;
                    }
                    if let Some(value) = line.strip_prefix("range: ") {
                        range = Some(value.to_owned());
                    }
                }
                let start = range
                    .as_deref()
                    .and_then(|r| r.strip_prefix("bytes=")?.strip_suffix('-')?.parse().ok());
                seen.lock().unwrap().push(range);
                let _ = stream.write_all(&reply(start));
            }
        });
        Server { url, ranges }
    }

    /// The file from the requested position, cut off after `limit` body bytes.
    fn file(limit: usize) -> Reply {
        Box::new(move |start| {
            let all = content();
            let body = &all[start.unwrap_or(0) as usize..];
            let mut reply = match start {
                Some(s) => format!(
                    "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {s}-{}/{}\r\n",
                    all.len() - 1,
                    all.len()
                ),
                None => "HTTP/1.1 200 OK\r\n".into(),
            }
            .into_bytes();
            reply.extend(
                format!(
                    "Content-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                )
                .bytes(),
            );
            reply.extend(&body[..limit.min(body.len())]);
            reply
        })
    }

    fn raw(reply: impl Into<Vec<u8>>) -> Reply {
        let reply = reply.into();
        Box::new(move |_| reply.clone())
    }

    fn status(line: &str) -> Reply {
        raw(format!(
            "HTTP/1.1 {line}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        ))
    }

    struct Run {
        _dir: tempfile::TempDir,
        dest: PathBuf,
        cancel: CancellationToken,
    }

    impl Run {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            Self {
                dest: dir.path().join("models").join("file.bin"),
                _dir: dir,
                cancel: CancellationToken::new(),
            }
        }

        fn leave_partial(&self, bytes: &[u8]) {
            fs::create_dir_all(self.dest.parent().unwrap()).unwrap();
            fs::write(partial_path(&self.dest), bytes).unwrap();
        }

        fn get(&self, server: &Server) -> Result<(), DownloadError> {
            let source = Source {
                url: &server.url,
                bytes: content().len() as u64,
                sha256: &sha(&content()),
            };
            download(&source, &self.dest, &self.cancel, |_| {})
        }

        fn assert_complete(&self) {
            assert_eq!(fs::read(&self.dest).unwrap(), content());
            assert!(!partial_path(&self.dest).exists());
        }

        fn assert_nothing_left(&self) {
            assert!(!self.dest.exists());
            assert!(!partial_path(&self.dest).exists());
        }
    }

    #[test]
    fn saves_the_verified_file_and_reports_progress() {
        let run = Run::new();
        let server = serve(vec![file(usize::MAX)]);
        let source = Source {
            url: &server.url,
            bytes: 300_000,
            sha256: &sha(&content()),
        };
        let mut seen = Vec::new();
        download(&source, &run.dest, &run.cancel, |n| seen.push(n)).unwrap();
        run.assert_complete();
        assert_eq!(seen.first(), Some(&0));
        assert_eq!(seen.last(), Some(&300_000));
        assert!(seen.is_sorted());
    }

    #[test]
    fn continues_by_itself_after_a_lost_connection() {
        let run = Run::new();
        let server = serve(vec![file(100_000), status("503 Busy"), file(usize::MAX)]);
        run.get(&server).unwrap();
        run.assert_complete();
        let ranges = server.ranges.lock().unwrap();
        assert_eq!(ranges[0], None);
        assert!(ranges[1].is_some() && ranges[1] == ranges[2]);
    }

    #[test]
    fn continues_a_partial_file_from_an_earlier_run() {
        let run = Run::new();
        run.leave_partial(&content()[..120_000]);
        let server = serve(vec![file(usize::MAX)]);
        run.get(&server).unwrap();
        run.assert_complete();
        let ranges = server.ranges.lock().unwrap();
        assert_eq!(*ranges, [Some("bytes=120000-".to_owned())]);
    }

    #[test]
    fn starts_over_when_the_server_cannot_continue() {
        for first in [
            status("416 Range Not Satisfiable"),
            raw(
                "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 5-9/10\r\nContent-Length: 5\r\nConnection: close\r\n\r\nabcde",
            ),
        ] {
            let run = Run::new();
            run.leave_partial(&content()[..120_000]);
            let server = serve(vec![first, file(usize::MAX)]);
            run.get(&server).unwrap();
            run.assert_complete();
            assert_eq!(server.ranges.lock().unwrap()[1], None);
        }
    }

    #[test]
    fn a_damaged_partial_file_is_caught_and_deleted() {
        let run = Run::new();
        run.leave_partial(&[9; 120_000]);
        let server = serve(vec![file(usize::MAX)]);
        assert_eq!(run.get(&server), Err(DownloadError::Mismatch));
        run.assert_nothing_left();
    }

    #[test]
    fn a_different_file_is_refused() {
        let wrong_bytes = [
            b"HTTP/1.1 200 OK\r\nContent-Length: 300000\r\nConnection: close\r\n\r\n".to_vec(),
            vec![1; 300_000],
        ]
        .concat();
        let no_length = [
            b"HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n".to_vec(),
            vec![1; 300_001],
        ]
        .concat();
        for reply in [
            raw("HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\nhello"),
            raw(wrong_bytes),
            raw(no_length),
        ] {
            let run = Run::new();
            assert_eq!(run.get(&serve(vec![reply])), Err(DownloadError::Mismatch));
            run.assert_nothing_left();
        }
    }

    #[test]
    fn permanent_errors_are_not_retried() {
        let run = Run::new();
        let server = serve(vec![status("404 Not Found"), file(usize::MAX)]);
        assert_eq!(run.get(&server), Err(DownloadError::Server(404)));
        assert_eq!(server.ranges.lock().unwrap().len(), 1);
    }

    #[test]
    fn an_unreachable_server_fails_and_keeps_the_partial_file() {
        let run = Run::new();
        run.leave_partial(&content()[..1000]);
        let server = serve(vec![]);
        thread::sleep(Duration::from_millis(50)); // the listener closes
        assert_eq!(run.get(&server), Err(DownloadError::Offline));
        assert_eq!(
            fs::read(partial_path(&run.dest)).unwrap(),
            content()[..1000]
        );
    }

    #[test]
    fn cancelling_deletes_the_partial_file() {
        let run = Run::new();
        let server = serve(vec![file(100_000), file(100_000), file(usize::MAX)]);
        let source = Source {
            url: &server.url,
            bytes: 300_000,
            sha256: &sha(&content()),
        };
        // The first report comes before any data, so this always cancels early.
        let result = download(&source, &run.dest, &run.cancel, |_| run.cancel.cancel());
        assert_eq!(result, Err(DownloadError::Cancelled));
        run.assert_nothing_left();
    }

    #[test]
    fn plain_http_is_refused_outside_this_pc() {
        let run = Run::new();
        let source = Source {
            url: "http://localhost.invalid/file",
            bytes: 10,
            sha256: "",
        };
        assert!(download(&source, &run.dest, &run.cancel, |_| {}).is_err());
        assert!(!run.dest.exists());
    }
}
