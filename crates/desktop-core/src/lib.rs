//! Building blocks shared by Unmetered Labs desktop apps. Independent of Tauri
//! so that everything here can be tested without a window.

pub mod download;
#[cfg(windows)]
pub mod field;
pub mod hardware;
#[cfg(windows)]
pub mod insert;
pub mod library;
pub mod logging;
pub mod microphone;
pub mod open;
pub mod process;
pub mod recorder;
pub mod sound;
pub mod store;

/// Shows a message without needing a window. Returns once it is closed.
#[cfg(windows)]
pub fn alert(title: &str, text: &str) {
    use windows::{
        Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MB_OK, MB_SETFOREGROUND, MessageBoxW},
        core::HSTRING,
    };
    // SAFETY: both strings are null-terminated and outlive the call.
    unsafe {
        MessageBoxW(
            None,
            &HSTRING::from(text),
            &HSTRING::from(title),
            MB_OK | MB_ICONERROR | MB_SETFOREGROUND,
        )
    };
}

/// Other systems are not supported yet.
#[cfg(not(windows))]
pub fn alert(title: &str, text: &str) {
    eprintln!("{title}: {text}");
}
