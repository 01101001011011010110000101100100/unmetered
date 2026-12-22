//! Lets the main window play the sound of a row in its list. The page asks by
//! id, as it never learns file paths, and only files that the user added or
//! recorded can be reached.

use crate::AppState;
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
    // Files on network drives can be slow.
    tauri::async_runtime::spawn_blocking(move || {
        let id = request.uri().path().trim_start_matches('/').parse();
        let path = id
            .ok()
            .filter(|_| allowed)
            .and_then(|id| app.state::<AppState>().jobs.sound(id));
        let range = request.headers().get(header::RANGE);
        let range = range.and_then(|r| r.to_str().ok());
        responder.respond(path.map_or_else(not_found, |path| answer(&path, range)));
    });
}
