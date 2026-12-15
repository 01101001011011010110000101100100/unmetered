//! Clipboard paste that restores the previous clipboard only after the target
//! app has read the dictated text.
//!
//! The text is offered with delayed rendering, so Windows calls back at the
//! moment a program reads it. A fixed delay is unsafe: a busy app that handles
//! Ctrl+V late would paste the user's old clipboard instead.
use crate::insert::{Res, chord, ensure_target, tune};
use std::{
    cell::RefCell,
    thread::sleep,
    time::{Duration, Instant},
};
use windows::Win32::{
    Foundation::{GlobalFree, HANDLE, HGLOBAL, HWND, LPARAM, LRESULT, WPARAM},
    System::{
        DataExchange::*,
        Memory::{GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock},
        Ole::CF_UNICODETEXT,
    },
    UI::{
        Input::KeyboardAndMouse::{VK_CONTROL, VK_V},
        WindowsAndMessaging::*,
    },
};
use windows::core::w;

const UNICODE: u32 = CF_UNICODETEXT.0 as u32;

#[derive(Debug, PartialEq, Clone, Copy)]
pub enum Outcome {
    /// The target read the text and the old clipboard is back.
    Pasted,
    /// No confirmed read in time: the app is frozen, the field refused the
    /// paste, or a clipboard tool hid the read. The dictated text stays on the
    /// clipboard, so a late Ctrl+V can never paste unrelated content. A
    /// "responsive" window proves nothing: it can answer messages while its
    /// keyboard input is still queued.
    LeftOnClipboard,
    /// Another program replaced the clipboard, so it was not touched again.
    ClipboardTaken,
}

struct Offer {
    bytes: Vec<u8>,
    target_pid: u32,
    read_by_target: bool,
    read_by_other: bool,
    /// Chromium reads the clipboard without a window, so its reads are anonymous.
    chromium: bool,
    sent: bool,
    /// Processes that read before Ctrl+V was sent: clipboard watchers.
    watchers: Vec<u32>,
}

impl Offer {
    fn record(&mut self, reader: u32) {
        if !self.sent {
            self.watchers.push(reader);
        }
        let from_target = reader == self.target_pid || (reader == 0 && self.chromium);
        if self.sent && from_target && !self.watchers.contains(&reader) {
            self.read_by_target = true;
        } else {
            self.read_by_other = true;
        }
    }
}

thread_local! {
    static OFFER: RefCell<Option<Offer>> = const { RefCell::new(None) };
}

/// For tests: which processes read the offered text, and when.
static READS: std::sync::Mutex<Vec<(Instant, u32)>> = std::sync::Mutex::new(Vec::new());

pub fn reads(since: Instant) -> Vec<(u128, u32)> {
    let all = READS.lock().map(|r| r.clone()).unwrap_or_default();
    all.iter()
        .map(|(t, pid)| (t.saturating_duration_since(since).as_millis(), *pid))
        .collect()
}

struct Clipboard;
impl Clipboard {
    fn open(owner: Option<HWND>) -> Res<Self> {
        for _ in 0..100 {
            if unsafe { OpenClipboard(owner) }.is_ok() {
                return Ok(Self);
            }
            sleep(Duration::from_millis(10));
        }
        Err("clipboard busy".into())
    }
}
impl Drop for Clipboard {
    fn drop(&mut self) {
        let _ = unsafe { CloseClipboard() };
    }
}

fn put(format: u32, bytes: &[u8]) -> Res<()> {
    unsafe {
        let mem = GlobalAlloc(GMEM_MOVEABLE, bytes.len().max(1)).map_err(|e| e.to_string())?;
        let p = GlobalLock(mem) as *mut u8;
        if p.is_null() {
            let _ = GlobalFree(Some(mem));
            return Err("GlobalLock failed".into());
        }
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), p, bytes.len());
        let _ = GlobalUnlock(mem);
        if let Err(e) = SetClipboardData(format, Some(HANDLE(mem.0))) {
            let _ = GlobalFree(Some(mem));
            return Err(e.to_string());
        }
    }
    Ok(())
}

fn get(format: u32) -> Option<Vec<u8>> {
    unsafe {
        let mem = HGLOBAL(GetClipboardData(format).ok()?.0);
        let len = GlobalSize(mem);
        let p = GlobalLock(mem) as *const u8;
        if p.is_null() {
            return None;
        }
        let out = std::slice::from_raw_parts(p, len).to_vec();
        let _ = GlobalUnlock(mem);
        Some(out)
    }
}

/// Keeps content out of clipboard history and cloud sync.
fn private_format() -> u32 {
    unsafe { RegisterClipboardFormatW(w!("ExcludeClipboardContentFromMonitorProcessing")) }
}

pub type Saved = Vec<(u32, Vec<u8>)>;

/// Copies every memory-backed format so rich text, images and file lists
/// survive. GDI handle formats are skipped; Windows rebuilds them from DIBs.
/// Refuses, rather than losing data, when a format cannot be read.
fn snapshot() -> Res<Saved> {
    const MAX: usize = 64 * 1024 * 1024;
    let (mut out, mut total, mut format) = (Vec::new(), 0, 0);
    loop {
        format = unsafe { EnumClipboardFormats(format) };
        match format {
            0 => return Ok(out),
            2 | 3 | 9 | 14 | 0x80..=0x8E | 0x300..=0x3FF => continue,
            _ => {}
        }
        let bytes = get(format).ok_or_else(|| {
            format!("clipboard format {format} cannot be preserved; left untouched")
        })?;
        total += bytes.len();
        if total > MAX {
            return Err("clipboard content too large to preserve; left untouched".into());
        }
        out.push((format, bytes));
    }
}

/// For tests: the full clipboard, to compare before and after. Never logged.
pub fn contents() -> Res<Saved> {
    let _c = Clipboard::open(None)?;
    let mut all = snapshot()?;
    let private = private_format();
    all.retain(|(f, _)| *f != private);
    all.sort();
    Ok(all)
}

/// For tests: gives the user their clipboard back after a run that left text on it.
pub fn put_back(saved: &Saved) -> Res<()> {
    let owner = Owner::new()?;
    {
        let _c = Clipboard::open(Some(owner.0))?;
        unsafe { EmptyClipboard() }.map_err(|e| e.to_string())?;
    }
    restore(&owner, saved).map(|_| ())
}

fn render() {
    let Ok(Some(bytes)) = OFFER.try_with(|o| o.borrow().as_ref().map(|o| o.bytes.clone())) else {
        return;
    };
    let mut reader = 0;
    if let Ok(hwnd) = unsafe { GetOpenClipboardWindow() } {
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut reader)) };
    }
    if let Ok(mut r) = READS.lock() {
        r.push((Instant::now(), reader));
    }
    if put(UNICODE, &bytes).is_ok() {
        OFFER.with(|o| {
            if let Some(o) = o.borrow_mut().as_mut() {
                o.record(reader);
            }
        });
    }
}

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match msg {
        WM_RENDERFORMAT if wp.0 as u32 == UNICODE => render(),
        // Sent when our window closes while the text is still unread.
        WM_RENDERALLFORMATS => {
            if let Ok(_c) = Clipboard::open(Some(hwnd))
                && owns(hwnd)
            {
                render();
            }
        }
        _ => return unsafe { DefWindowProcW(hwnd, msg, wp, lp) },
    }
    LRESULT(0)
}

fn owns(hwnd: HWND) -> bool {
    unsafe { GetClipboardOwner() }.is_ok_and(|o| o == hwnd)
}

struct Owner(HWND);
impl Owner {
    fn new() -> Res<Self> {
        let class = WNDCLASSW {
            lpfnWndProc: Some(wndproc),
            lpszClassName: w!("UnmeteredPaste"),
            ..Default::default()
        };
        unsafe {
            RegisterClassW(&class); // fails harmlessly when already registered
            CreateWindowExW(
                Default::default(),
                w!("UnmeteredPaste"),
                None,
                Default::default(),
                0,
                0,
                0,
                0,
                Some(HWND_MESSAGE),
                None,
                None,
                None,
            )
        }
        .map(Self)
        .map_err(|e| e.to_string())
    }
    /// Answers read requests for `ms`, or until the target has read.
    fn pump(&self, ms: u64) {
        let until = Instant::now() + Duration::from_millis(ms);
        while Instant::now() < until && !state(|o| o.read_by_target) {
            self.pump_once();
            sleep(Duration::from_millis(5));
        }
    }
    fn pump_once(&self) {
        let mut msg = MSG::default();
        while unsafe { PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE) }.as_bool() {
            unsafe { DispatchMessageW(&msg) };
        }
    }
}
impl Drop for Owner {
    fn drop(&mut self) {
        let _ = unsafe { DestroyWindow(self.0) };
        OFFER.set(None);
    }
}

fn state(f: impl Fn(&Offer) -> bool) -> bool {
    OFFER.with(|o| o.borrow().as_ref().is_some_and(f))
}

/// Puts the text on the open clipboard as a promise, not as data.
fn offer() -> Res<()> {
    unsafe { EmptyClipboard() }.map_err(|e| e.to_string())?;
    put(private_format(), &[0; 4])?;
    // A delayed SetClipboardData returns null even on success, so check after.
    let _ = unsafe { SetClipboardData(UNICODE, None) };
    unsafe { IsClipboardFormatAvailable(UNICODE) }.map_err(|e| e.to_string())
}

fn restore(owner: &Owner, saved: &Saved) -> Res<bool> {
    let _c = Clipboard::open(Some(owner.0))?;
    if !owns(owner.0) {
        return Ok(false);
    }
    unsafe { EmptyClipboard() }.map_err(|e| e.to_string())?;
    for (format, bytes) in saved {
        put(*format, bytes)?;
    }
    if !saved.is_empty() {
        put(private_format(), &[0; 4])?;
    }
    // Closing the owner window sends WM_RENDERALLFORMATS even now. Without
    // this, it would overwrite the restored text with the dictated text.
    OFFER.set(None);
    Ok(true)
}

/// A read ends the notifications, so the text must be offered afresh.
fn offer_again(owner: &Owner) -> Res<bool> {
    let _c = Clipboard::open(Some(owner.0))?;
    if !owns(owner.0) {
        return Ok(false);
    }
    OFFER.with(|o| {
        if let Some(o) = o.borrow_mut().as_mut() {
            o.read_by_other = false;
        }
    });
    offer().map(|()| true)
}

fn is_chromium(target: isize) -> bool {
    let mut buf = [0u16; 64];
    let n = unsafe { GetClassNameW(HWND(target as *mut _), &mut buf) };
    String::from_utf16_lossy(&buf[..n as usize]).starts_with("Chrome_WidgetWin_")
}

pub fn paste(target: isize, text: &str) -> Res<Outcome> {
    ensure_target(target)?;
    let mut target_pid = 0;
    unsafe { GetWindowThreadProcessId(HWND(target as *mut _), Some(&mut target_pid)) };
    let bytes = text
        .encode_utf16()
        .chain([0])
        .flat_map(u16::to_le_bytes)
        .collect();
    let owner = Owner::new()?;
    let saved = {
        let _c = Clipboard::open(Some(owner.0))?;
        let saved = snapshot()?;
        OFFER.set(Some(Offer {
            bytes,
            target_pid,
            read_by_target: false,
            read_by_other: false,
            chromium: is_chromium(target),
            sent: false,
            watchers: Vec::new(),
        }));
        if let Err(e) = offer() {
            drop(_c);
            restore(&owner, &saved)?;
            return Err(e);
        }
        saved
    };
    owner.pump(60); // lets clipboard watchers reveal themselves
    if state(|o| o.read_by_other) && !offer_again(&owner)? {
        return Ok(Outcome::ClipboardTaken);
    }
    OFFER.with(|o| {
        if let Some(o) = o.borrow_mut().as_mut() {
            o.sent = true;
        }
    });
    if let Err(e) = ensure_target(target).and_then(|()| chord(&[VK_CONTROL, VK_V])) {
        restore(&owner, &saved)?; // nothing was sent, so this is safe
        return Err(e);
    }

    let deadline = Instant::now() + Duration::from_millis(tune("TRN_DEADLINE_MS", 10_000));
    let mut pause = 50;
    loop {
        owner.pump(pause);
        if state(|o| o.read_by_target) {
            // Some apps read twice; stay available briefly.
            let until = Instant::now() + Duration::from_millis(150);
            while Instant::now() < until {
                owner.pump_once();
                sleep(Duration::from_millis(5));
            }
            return Ok(if restore(&owner, &saved)? {
                Outcome::Pasted
            } else {
                Outcome::ClipboardTaken
            });
        }
        if !owns(owner.0) {
            return Ok(Outcome::ClipboardTaken);
        }
        if Instant::now() > deadline {
            return Ok(Outcome::LeftOnClipboard);
        }
        // A clipboard tool read it first, which ends the notifications: offer again.
        if state(|o| o.read_by_other) {
            if !offer_again(&owner)? {
                return Ok(Outcome::ClipboardTaken);
            }
            pause = (pause * 2).min(500);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn offer(chromium: bool) -> Offer {
        Offer {
            bytes: vec![],
            target_pid: 7,
            read_by_target: false,
            read_by_other: false,
            chromium,
            sent: true,
            watchers: vec![],
        }
    }

    #[test]
    fn target_read_after_ctrl_v_counts() {
        let mut o = offer(false);
        o.record(7);
        assert!(o.read_by_target);
    }

    #[test]
    fn reads_before_ctrl_v_never_count_even_from_the_target() {
        let mut o = offer(false);
        o.sent = false;
        o.record(7);
        o.sent = true;
        o.record(7);
        assert!(!o.read_by_target && o.read_by_other);
    }

    #[test]
    fn anonymous_read_counts_only_for_chromium() {
        let mut other = offer(false);
        other.record(0);
        assert!(!other.read_by_target);
        let mut chrome = offer(true);
        chrome.record(0);
        assert!(chrome.read_by_target);
    }

    #[test]
    fn anonymous_watcher_is_not_mistaken_for_chromium() {
        let mut o = offer(true);
        o.sent = false;
        o.record(0);
        o.sent = true;
        o.record(0);
        assert!(!o.read_by_target);
    }

    #[test]
    fn other_programs_never_count() {
        let mut o = offer(true);
        o.record(9);
        assert!(!o.read_by_target && o.read_by_other);
    }
}
