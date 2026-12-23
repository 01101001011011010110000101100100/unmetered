//! Lets the main window show the image and the result. The page asks by number,
//! as it never needs file paths, and nothing else can be reached.

use crate::AppState;
use tauri::{
    Manager, Runtime, UriSchemeContext, UriSchemeResponder,
    http::{Request, Response, StatusCode, header},
};

/// Also part of the content security policy in `tauri.conf.json`.
pub const SCHEME: &str = "view";

pub fn serve<R: Runtime>(
    context: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let allowed = context.webview_label() == "main";
    let app = context.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let name = request.uri().path().trim_start_matches('/');
        let path = app.state::<AppState>().studio.view(name);
        let file = path.filter(|_| allowed).and_then(|p| std::fs::read(p).ok());
        let mut response = Response::new(Vec::new());
        if let Some(file) = file {
            let kind = if file.starts_with(b"\x89PNG") {
                "image/png"
            } else {
                "image/jpeg"
            };
            let headers = response.headers_mut();
            headers.insert(header::CONTENT_TYPE, header::HeaderValue::from_static(kind));
            // Private images must not stay in the browser's cache.
            headers.insert(
                header::CACHE_CONTROL,
                header::HeaderValue::from_static("no-store"),
            );
            *response.body_mut() = file;
        } else {
            *response.status_mut() = StatusCode::NOT_FOUND;
        }
        responder.respond(response);
    });
}
