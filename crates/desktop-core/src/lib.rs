//! Building blocks shared by Unmetered Labs desktop apps. Independent of Tauri
//! so that everything here can be tested without a window.

pub mod download;
#[cfg(windows)]
pub mod field;
pub mod hardware;
#[cfg(windows)]
pub mod insert;
pub mod logging;
pub mod store;
