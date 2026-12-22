//! Lets the main window play results and voice samples. The page asks by id, as
//! it never learns file paths, and nothing else can be reached.

use crate::AppState;
use std::path::PathBuf;
use tauri::{
    Manager, Runtime, UriSchemeContext, UriSchemeResponder,
    http::{Request, header},
};
use unmetered_desktop_core::sound::{answer, not_found};

/// Also part of the content security policy in `tauri.conf.json`.
pub const SCHEME: &str = "sound";

pub fn serve<R: Runtime>(
    context: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let allowed = context.webview_label() == "main";
    let app = context.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let name = request.uri().path().trim_start_matches('/');
        let path = find(&app.state(), name).filter(|_| allowed);
        let range = request.headers().get(header::RANGE);
        let range = range.and_then(|r| r.to_str().ok());
        responder.respond(path.map_or_else(not_found, |path| answer(&path, range)));
    });
}

/// The id of a result, "sample-" and the id of a voice, or "draft-" and the id
/// of a sample that is not saved yet.
fn find(state: &AppState, name: &str) -> Option<PathBuf> {
    if let Some(id) = name.strip_prefix("sample-") {
        let own = state.own.sample(id).map(|(path, _)| path);
        return own.or_else(|| Some(state.speeches.sample_file(&state.voice(id)?)));
    }
    if let Some(id) = name.strip_prefix("draft-") {
        return state.own.draft_file(id.parse().ok()?);
    }
    state.speeches.sound(name.parse().ok()?)
}
