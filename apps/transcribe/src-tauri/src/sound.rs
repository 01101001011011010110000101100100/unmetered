//! Lets the main window play the sound of a row in its list. The page asks by
//! id, as it never learns file paths, and only files that the user added or
//! recorded can be reached.

use crate::AppState;
use std::{
    fs::File,
    io::{self, Read, Seek, SeekFrom},
    path::Path,
};
use tauri::{
    Manager, Runtime, UriSchemeContext, UriSchemeResponder,
    http::{Request, Response, StatusCode, header},
};

/// Also part of the content security policy in `tauri.conf.json`.
pub const SCHEME: &str = "sound";
/// The player asks again for the rest, so long videos never fill the memory.
const MAX_BYTES: u64 = 1024 * 1024;

pub fn serve<R: Runtime>(
    context: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let allowed = context.webview_label() == "main";
    let app = context.app_handle().clone();
    // Files on network drives can be slow.
    tauri::async_runtime::spawn_blocking(move || {
        let id = request.uri().path().trim_start_matches('/').parse();
        let path = id
            .ok()
            .filter(|_| allowed)
            .and_then(|id| app.state::<AppState>().jobs.sound(id));
        let range = request.headers().get(header::RANGE);
        let range = range.and_then(|r| r.to_str().ok()).unwrap_or("bytes=0-");
        let response = path.map(|path| answer(&path, range));
        responder.respond(match response {
            Some(Ok(response)) => response,
            _ => empty(StatusCode::NOT_FOUND),
        });
    });
}

fn answer(path: &Path, range: &str) -> io::Result<Response<Vec<u8>>> {
    let mut file = File::open(path)?;
    let length = file.metadata()?.len();
    let Some((start, end)) = part(range, length) else {
        return Ok(empty(StatusCode::RANGE_NOT_SATISFIABLE));
    };
    file.seek(SeekFrom::Start(start))?;
    let mut bytes = Vec::new();
    file.take(end - start + 1).read_to_end(&mut bytes)?;
    Response::builder()
        .status(StatusCode::PARTIAL_CONTENT)
        .header(header::CONTENT_TYPE, media_type(path))
        .header(header::ACCEPT_RANGES, "bytes")
        .header(
            header::CONTENT_RANGE,
            format!("bytes {start}-{end}/{length}"),
        )
        // The web view must not keep copies of private sound.
        .header(header::CACHE_CONTROL, "no-store")
        .body(bytes)
        .map_err(io::Error::other)
}

/// First and last byte to send for a header such as "bytes=0-".
fn part(range: &str, length: u64) -> Option<(u64, u64)> {
    let (from, to) = range.strip_prefix("bytes=")?.split_once('-')?;
    let last = length.checked_sub(1)?;
    let (start, end) = if from.is_empty() {
        (length.saturating_sub(to.parse().ok()?), last)
    } else if to.is_empty() {
        (from.parse().ok()?, last)
    } else {
        (from.parse().ok()?, to.parse::<u64>().ok()?.min(last))
    };
    (start <= end).then(|| (start, end.min(start + MAX_BYTES - 1)))
}

fn media_type(path: &Path) -> &'static str {
    let extension = path.extension().unwrap_or_default().to_string_lossy();
    match extension.to_ascii_lowercase().as_str() {
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" | "mp4" | "m4v" | "mov" | "3gp" => "video/mp4",
        "aac" => "audio/aac",
        "flac" => "audio/flac",
        "ogg" | "opus" => "audio/ogg",
        "webm" | "mkv" => "video/webm",
        _ => "application/octet-stream",
    }
}

fn empty(status: StatusCode) -> Response<Vec<u8>> {
    let mut response = Response::new(Vec::new());
    *response.status_mut() = status;
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_existing_parts_are_sent_in_small_pieces() {
        assert_eq!(part("bytes=0-", 10), Some((0, 9)));
        assert_eq!(part("bytes=3-5", 10), Some((3, 5)));
        assert_eq!(part("bytes=3-50", 10), Some((3, 9)));
        assert_eq!(part("bytes=-4", 10), Some((6, 9)));
        assert_eq!(part("bytes=5-", 1 << 40), Some((5, MAX_BYTES + 4)));
        for bad in [
            "bytes=10-",
            "bytes=5-3",
            "bytes=x-",
            "bytes=-0",
            "items=0-",
            "",
        ] {
            assert_eq!(part(bad, 10), None, "{bad}");
        }
        assert_eq!(part("bytes=0-", 0), None);
    }
}
