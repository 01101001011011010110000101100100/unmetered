//! Answers the web view's requests for the sound of a file, in parts, so that
//! long files never fill the memory. Which file is the app's decision.

use http::{Response, StatusCode, header};
use std::{
    fs::File,
    io::{self, Read, Seek, SeekFrom},
    path::Path,
};

/// The player asks again for the rest.
const MAX_BYTES: u64 = 1024 * 1024;

/// `range` is the request's header of that name, if any.
pub fn answer(path: &Path, range: Option<&str>) -> Response<Vec<u8>> {
    send(path, range.unwrap_or("bytes=0-")).unwrap_or_else(|_| not_found())
}

pub fn not_found() -> Response<Vec<u8>> {
    empty(StatusCode::NOT_FOUND)
}

fn send(path: &Path, range: &str) -> io::Result<Response<Vec<u8>>> {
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
