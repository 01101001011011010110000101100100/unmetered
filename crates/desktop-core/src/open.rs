//! Opens folders, texts and the project's own pages in other programs.

use std::{
    ffi::OsStr,
    io,
    path::{Path, PathBuf},
    process::Command,
};

/// The only pages the apps can open, and only after a click on their link. The
/// same addresses are in packages/ui/support-state.ts.
const SUPPORT_LINKS: [&str; 2] = [
    "https://github.com/sponsors/01101001011011010110000101100100",
    "https://github.com/01101001011011010110000101100100/unmetered",
];

/// Opens a support link in the user's browser and ignores everything else.
pub fn open_support_link(url: &str) {
    if !SUPPORT_LINKS.contains(&url) {
        log::warn!("refused to open an unknown link");
        return;
    }
    // Tests must not open a browser.
    #[cfg(debug_assertions)]
    if let Some(path) = std::env::var_os("UNMETERED_TEST_LINK") {
        let _ = std::fs::write(path, url);
        return;
    }
    if let Err(e) = open_outside(url) {
        log::error!("opening the browser failed: {:?}", e.kind());
    }
}

/// Opens a text that was installed with the app.
pub fn open_text(file: &Path) -> io::Result<()> {
    let file = plain(file);
    if !file.is_file() {
        return Err(io::ErrorKind::NotFound.into());
    }
    // Tests must not open an editor.
    #[cfg(debug_assertions)]
    if let Some(path) = std::env::var_os("UNMETERED_TEST_LINK") {
        return std::fs::write(path, file.to_string_lossy().as_bytes());
    }
    open_outside(file)
}

/// Opens a folder or a web address with the program the user prefers for it.
pub fn open_outside(target: impl AsRef<OsStr>) -> io::Result<()> {
    let program = if cfg!(windows) {
        "explorer"
    } else if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    Command::new(program).arg(target).spawn().map(|_| ())
}

/// Explorer does not accept the `\\?\` form that the resource folder can have.
fn plain(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    PathBuf::from(text.strip_prefix(r"\\?\").unwrap_or(&text))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_page_links_only_to_addresses_that_open() {
        let page = include_str!("../../../packages/ui/support-state.ts");
        for link in SUPPORT_LINKS {
            assert!(page.contains(&format!("\"{link}\"")), "{link}");
        }
        assert_eq!(page.matches("https://").count(), SUPPORT_LINKS.len());
    }
}
