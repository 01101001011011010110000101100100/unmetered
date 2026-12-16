//! Puts text into another program by pasting it, then gives the user their
//! clipboard back.
//!
//! The text is offered with delayed rendering, so Windows calls back at the
//! moment a program reads it. Restoring after a fixed delay is unsafe: a busy
//! program that handles Ctrl+V late would paste the user's old clipboard.

use std::{
    cell::RefCell,
    path::Path,
    thread::sleep,
    time::{Duration, Instant},
};
use windows::{
    Win32::{
        Foundation::{
            CloseHandle, GlobalFree, HANDLE, HGLOBAL, HWND, LPARAM, LRESULT, RECT, WPARAM,
        },
        Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW},
        System::{
            DataExchange::{
                CloseClipboard, EmptyClipboard, EnumClipboardFormats, GetClipboardData,
                GetClipboardOwner, GetOpenClipboardWindow, IsClipboardFormatAvailable,
                OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
            },
            Memory::{GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock},
            Ole::CF_UNICODETEXT,
            Threading::{
                OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
                QueryFullProcessImageNameW,
            },
        },
        UI::{
            Input::KeyboardAndMouse::{
                GetAsyncKeyState, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBD_EVENT_FLAGS, KEYBDINPUT,
                KEYEVENTF_KEYUP, SendInput, VIRTUAL_KEY, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN,
                VK_SHIFT, VK_V,
            },
            WindowsAndMessaging::{
                CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, EnumChildWindows,
                GetClassNameW, GetForegroundWindow, GetWindowRect, GetWindowThreadProcessId,
                HWND_MESSAGE, MSG, PM_REMOVE, PeekMessageW, RegisterClassW, WM_RENDERALLFORMATS,
                WM_RENDERFORMAT, WNDCLASSW,
            },
        },
    },
    core::{BOOL, HSTRING, PWSTR, w},
};

const TEXT: u32 = CF_UNICODETEXT.0 as u32;
/// How long a busy program may take before the text is left on the clipboard.
const PATIENCE: Duration = Duration::from_secs(5);
/// Larger clipboard contents are not copied, so nothing is pasted over them.
const MAX_SAVED_BYTES: usize = 64 * 1024 * 1024;

#[derive(Debug, PartialEq, Clone, Copy)]
pub enum Outcome {
    /// The program read the text and the old clipboard is back.
    Pasted,
    /// Nothing confirmed that the text arrived: the program is frozen, the
    /// field refused it, or a clipboard tool hid the read. The text stays on
    /// the clipboard, so a late Ctrl+V cannot paste anything unrelated.
    LeftOnClipboard,
    /// Another program replaced the clipboard, so it was not touched again.
    ClipboardTaken,
}

/// Why nothing was inserted. The clipboard is unchanged.
#[derive(Debug, PartialEq, Clone, Copy)]
pub enum InsertError {
    /// A different window is in front now.
    FocusMoved,
    /// Modifier keys stayed down, which would turn the paste into a command.
    KeysHeld,
    /// Other programs kept the clipboard, or its content cannot be preserved.
    Clipboard,
    /// Windows blocked the key press.
    Blocked,
}

type Res<T> = Result<T, InsertError>;

impl From<windows::core::Error> for InsertError {
    fn from(_: windows::core::Error) -> Self {
        Self::Clipboard
    }
}

/// The window the user is working in, or 0.
pub fn foreground() -> isize {
    // SAFETY: has no preconditions.
    unsafe { GetForegroundWindow() }.0 as isize
}

/// The middle of a window in physical pixels.
pub fn center(window: isize) -> Option<(i32, i32)> {
    let mut rect = RECT::default();
    // SAFETY: an invalid window only returns an error; `rect` is writable.
    unsafe { GetWindowRect(hwnd(window), &mut rect) }.ok()?;
    Some(((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2))
}

/// What the program behind a window calls itself, such as "Google Chrome".
pub fn program_name(window: isize) -> Option<String> {
    let path = program_path(window)?;
    file_description(&path).or_else(|| {
        let name = Path::new(&path).file_stem()?;
        Some(name.to_string_lossy().into_owned())
    })
}

fn program_path(window: isize) -> Option<String> {
    let mut pid = 0;
    let mut path = [0u16; 1024];
    let mut length = path.len() as u32;
    // SAFETY: an invalid window leaves `pid` at 0, which cannot be opened.
    // `length` is the true size of `path`, and the handle is closed once.
    unsafe {
        GetWindowThreadProcessId(hwnd(window), Some(&mut pid));
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let path = PWSTR(path.as_mut_ptr());
        let found = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, path, &mut length);
        let _ = CloseHandle(process);
        found.ok()?;
    }
    Some(String::from_utf16_lossy(&path[..length as usize]))
}

fn file_description(path: &str) -> Option<String> {
    let path = HSTRING::from(path);
    // SAFETY: `path` ends with a zero and outlives the calls.
    let size = unsafe { GetFileVersionInfoSizeW(&path, None) };
    let mut info = vec![0u8; size as usize];
    // SAFETY: as above, and `info` has exactly the size that is given.
    unsafe { GetFileVersionInfoW(&path, None, size, info.as_mut_ptr().cast()) }.ok()?;
    let value = |name: &str, unit: usize| {
        let (mut start, mut length) = (std::ptr::null_mut(), 0);
        // SAFETY: Windows filled `info` and returns a range inside it.
        let found = unsafe {
            VerQueryValueW(
                info.as_ptr().cast(),
                &HSTRING::from(name),
                &mut start,
                &mut length,
            )
        };
        if !found.as_bool() || start.is_null() {
            return None;
        }
        // Copied byte by byte, as the range may not be aligned.
        // SAFETY: `length` counts units of `unit` bytes at `start`.
        let bytes =
            unsafe { std::slice::from_raw_parts(start.cast::<u8>(), length as usize * unit) };
        let units = bytes.as_chunks::<2>().0.iter();
        Some(units.map(|b| u16::from_le_bytes(*b)).collect::<Vec<_>>())
    };
    let language = value(r"\VarFileInfo\Translation", 1)?;
    let [language, codepage, ..] = language[..] else {
        return None;
    };
    let name = format!(r"\StringFileInfo\{language:04x}{codepage:04x}\FileDescription");
    let text = String::from_utf16_lossy(&value(&name, 2)?);
    let text = text.trim_matches(|c: char| c == '\0' || c.is_whitespace());
    (!text.is_empty()).then(|| text.to_owned())
}

/// Puts plain text on the clipboard, as if the user had copied it.
pub fn copy(text: &str) -> Res<()> {
    let owner = Owner::new()?;
    let _clipboard = Clipboard::open(Some(owner.0))?;
    // SAFETY: the clipboard is open and belongs to this thread.
    unsafe { EmptyClipboard() }?;
    put(TEXT, &wide(text))
}

/// Pastes into `target`, but only while it is the window in front.
pub fn paste(target: isize, text: &str) -> Res<Outcome> {
    wait_for_released_keys()?;
    ensure_in_front(target)?;
    let mut target_pid = 0;
    // SAFETY: an invalid window only leaves the number unchanged.
    unsafe { GetWindowThreadProcessId(hwnd(target), Some(&mut target_pid)) };
    let owner = Owner::new()?;
    let saved = {
        let _clipboard = Clipboard::open(Some(owner.0))?;
        let saved = snapshot()?;
        OFFER.set(Some(Offer {
            bytes: wide(text),
            target_pid,
            read_by_target: false,
            read_by_other: false,
            chromium: is_chromium(target),
            sent: false,
            watchers: Vec::new(),
        }));
        let offered = offer();
        if offered.is_err() {
            drop(_clipboard);
            restore(&owner, &saved)?;
        }
        offered?;
        saved
    };
    owner.answer(Duration::from_millis(60)); // clipboard tools reveal themselves
    if check(|o| o.read_by_other) && !offer_again(&owner)? {
        return Ok(Outcome::ClipboardTaken);
    }
    change(|o| o.sent = true);
    if let Err(e) = ensure_in_front(target).and_then(|()| press_ctrl_v()) {
        restore(&owner, &saved)?; // nothing was sent, so this is safe
        return Err(e);
    }

    let deadline = Instant::now() + PATIENCE;
    let mut pause = Duration::from_millis(50);
    loop {
        owner.answer(pause);
        if check(|o| o.read_by_target) {
            // Some programs read twice; stay available briefly.
            let until = Instant::now() + Duration::from_millis(150);
            while Instant::now() < until {
                owner.answer_once();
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
        // A clipboard tool read it first, which ends the notifications.
        if check(|o| o.read_by_other) {
            if !offer_again(&owner)? {
                return Ok(Outcome::ClipboardTaken);
            }
            pause = (pause * 2).min(Duration::from_millis(500));
        }
    }
}

fn hwnd(window: isize) -> HWND {
    HWND(window as *mut _)
}

fn wide(text: &str) -> Vec<u8> {
    let units = text.encode_utf16().chain([0]);
    units.flat_map(u16::to_le_bytes).collect()
}

fn ensure_in_front(target: isize) -> Res<()> {
    if target != 0 && foreground() == target {
        Ok(())
    } else {
        Err(InsertError::FocusMoved)
    }
}

/// The user may still be holding the shortcut that ended the dictation.
fn wait_for_released_keys() -> Res<()> {
    for _ in 0..200 {
        let held = [VK_CONTROL, VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN]
            .iter()
            // SAFETY: has no preconditions.
            .any(|k| unsafe { GetAsyncKeyState(i32::from(k.0)) } < 0);
        if !held {
            return Ok(());
        }
        sleep(Duration::from_millis(10));
    }
    Err(InsertError::KeysHeld)
}

fn press_ctrl_v() -> Res<()> {
    let key = |key: VIRTUAL_KEY, flags: KEYBD_EVENT_FLAGS| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: key,
                dwFlags: flags,
                ..Default::default()
            },
        },
    };
    let down = KEYBD_EVENT_FLAGS(0);
    let inputs = [
        key(VK_CONTROL, down),
        key(VK_V, down),
        key(VK_V, KEYEVENTF_KEYUP),
        key(VK_CONTROL, KEYEVENTF_KEYUP),
    ];
    // SAFETY: the inputs are fully initialized keyboard events.
    let sent = unsafe { SendInput(&inputs, size_of::<INPUT>() as i32) };
    if sent as usize == inputs.len() {
        Ok(())
    } else {
        Err(InsertError::Blocked)
    }
}

/// Chromium reads the clipboard without a window, so its reads are anonymous.
/// It can also be a part of another program's window, as in Microsoft Teams.
pub(crate) fn is_chromium(target: isize) -> bool {
    fn by_class(window: HWND) -> bool {
        let mut name = [0u16; 64];
        // SAFETY: an invalid window only gives an empty name.
        let length = unsafe { GetClassNameW(window, &mut name) };
        String::from_utf16_lossy(&name[..length as usize]).starts_with("Chrome_WidgetWin_")
    }
    unsafe extern "system" fn each(window: HWND, found: LPARAM) -> BOOL {
        if by_class(window) {
            // SAFETY: points to `found` below, which outlives the enumeration.
            unsafe { *(found.0 as *mut bool) = true };
            return BOOL(0);
        }
        BOOL(1)
    }
    let mut found = by_class(hwnd(target));
    if !found {
        let data = LPARAM(&raw mut found as isize);
        // SAFETY: `each` is only called during this call.
        let _ = unsafe { EnumChildWindows(Some(hwnd(target)), Some(each), data) };
    }
    found
}

/// The text while it is promised to the clipboard, and who has read it.
struct Offer {
    bytes: Vec<u8>,
    target_pid: u32,
    read_by_target: bool,
    read_by_other: bool,
    chromium: bool,
    /// Ctrl+V has been sent.
    sent: bool,
    /// Programs that read before that: clipboard tools.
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

fn check(test: impl Fn(&Offer) -> bool) -> bool {
    OFFER.with(|o| o.borrow().as_ref().is_some_and(test))
}

fn change(change: impl Fn(&mut Offer)) {
    OFFER.with(|o| {
        if let Some(offer) = o.borrow_mut().as_mut() {
            change(offer);
        }
    });
}

/// The open clipboard, closed again when dropped.
struct Clipboard;

impl Clipboard {
    fn open(owner: Option<HWND>) -> Res<Self> {
        for _ in 0..100 {
            // SAFETY: balanced by `drop`.
            if unsafe { OpenClipboard(owner) }.is_ok() {
                return Ok(Self);
            }
            sleep(Duration::from_millis(10));
        }
        Err(InsertError::Clipboard)
    }
}

impl Drop for Clipboard {
    fn drop(&mut self) {
        // SAFETY: opened by `open` on this thread.
        let _ = unsafe { CloseClipboard() };
    }
}

/// Requires the open clipboard.
fn put(format: u32, bytes: &[u8]) -> Res<()> {
    // SAFETY: `memory` is at least as large as `bytes` and locked while it is
    // written. Windows owns it after success; otherwise it is freed here.
    unsafe {
        let memory = GlobalAlloc(GMEM_MOVEABLE, bytes.len().max(1))?;
        let start = GlobalLock(memory).cast::<u8>();
        if start.is_null() {
            let _ = GlobalFree(Some(memory));
            return Err(InsertError::Clipboard);
        }
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), start, bytes.len());
        let _ = GlobalUnlock(memory);
        if let Err(e) = SetClipboardData(format, Some(HANDLE(memory.0))) {
            let _ = GlobalFree(Some(memory));
            return Err(e.into());
        }
    }
    Ok(())
}

/// Requires the open clipboard.
fn get(format: u32) -> Option<Vec<u8>> {
    // SAFETY: the clipboard keeps the memory alive while it is open, and
    // GlobalSize gives its true size.
    unsafe {
        let memory = HGLOBAL(GetClipboardData(format).ok()?.0);
        let length = GlobalSize(memory);
        let start = GlobalLock(memory).cast::<u8>();
        if start.is_null() {
            return None;
        }
        let bytes = std::slice::from_raw_parts(start, length).to_vec();
        let _ = GlobalUnlock(memory);
        Some(bytes)
    }
}

/// Keeps dictated text out of the clipboard history and its cloud sync.
fn mark_private() -> Res<()> {
    // SAFETY: the name is a valid constant string.
    let format =
        unsafe { RegisterClipboardFormatW(w!("ExcludeClipboardContentFromMonitorProcessing")) };
    put(format, &[0; 4])
}

type Saved = Vec<(u32, Vec<u8>)>;

/// Copies every format held in memory, so that rich text, images and file
/// lists survive. Formats that are handles to graphics objects are skipped;
/// Windows recreates them from the others. Fails rather than losing anything.
fn snapshot() -> Res<Saved> {
    let (mut saved, mut total, mut format) = (Vec::new(), 0, 0);
    loop {
        // SAFETY: the caller has opened the clipboard.
        format = unsafe { EnumClipboardFormats(format) };
        match format {
            0 => return Ok(saved),
            2 | 3 | 9 | 14 | 0x80..=0x8E | 0x300..=0x3FF => continue,
            _ => {}
        }
        let bytes = get(format).ok_or(InsertError::Clipboard)?;
        total += bytes.len();
        if total > MAX_SAVED_BYTES {
            return Err(InsertError::Clipboard);
        }
        saved.push((format, bytes));
    }
}

/// Puts the text on the open clipboard as a promise, not as data.
fn offer() -> Res<()> {
    // SAFETY: the clipboard is open and belongs to our window.
    unsafe { EmptyClipboard() }?;
    mark_private()?;
    // SAFETY: as above. This returns null even on success, so check after.
    let _ = unsafe { SetClipboardData(TEXT, None) };
    // SAFETY: has no preconditions.
    Ok(unsafe { IsClipboardFormatAvailable(TEXT) }?)
}

/// Being read ends the notifications, so the text must be offered afresh.
/// Returns false when another program has taken the clipboard.
fn offer_again(owner: &Owner) -> Res<bool> {
    let _clipboard = Clipboard::open(Some(owner.0))?;
    if !owns(owner.0) {
        return Ok(false);
    }
    change(|o| o.read_by_other = false);
    offer().map(|()| true)
}

/// Returns false when another program has taken the clipboard.
fn restore(owner: &Owner, saved: &Saved) -> Res<bool> {
    let _clipboard = Clipboard::open(Some(owner.0))?;
    if !owns(owner.0) {
        return Ok(false);
    }
    // SAFETY: the clipboard is open and belongs to our window.
    unsafe { EmptyClipboard() }?;
    for (format, bytes) in saved {
        put(*format, bytes)?;
    }
    if !saved.is_empty() {
        mark_private()?; // it is in the history already
    }
    // Closing the window sends WM_RENDERALLFORMATS even now. Without this, it
    // would replace the restored content with the dictated text.
    OFFER.set(None);
    Ok(true)
}

fn owns(window: HWND) -> bool {
    // SAFETY: has no preconditions.
    unsafe { GetClipboardOwner() }.is_ok_and(|owner| owner == window)
}

/// Called by Windows when a program reads the promised text.
fn render() {
    let Some(bytes) = OFFER.with(|o| o.borrow().as_ref().map(|o| o.bytes.clone())) else {
        return;
    };
    let mut reader = 0;
    // SAFETY: the window comes from Windows; `reader` is writable.
    unsafe {
        if let Ok(window) = GetOpenClipboardWindow() {
            GetWindowThreadProcessId(window, Some(&mut reader));
        }
    }
    if put(TEXT, &bytes).is_ok() {
        change(|o| o.record(reader));
    }
}

unsafe extern "system" fn window_proc(
    window: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match message {
        WM_RENDERFORMAT if wparam.0 as u32 == TEXT => render(),
        // Our window closes while the text is still unread.
        WM_RENDERALLFORMATS => {
            if let Ok(_clipboard) = Clipboard::open(Some(window))
                && owns(window)
            {
                render();
            }
        }
        // SAFETY: passes on exactly what Windows sent.
        _ => return unsafe { DefWindowProcW(window, message, wparam, lparam) },
    }
    LRESULT(0)
}

/// An invisible window, which Windows needs for delayed rendering.
struct Owner(HWND);

impl Owner {
    fn new() -> Res<Self> {
        let class = WNDCLASSW {
            lpfnWndProc: Some(window_proc),
            lpszClassName: w!("UnmeteredInsert"),
            ..Default::default()
        };
        // SAFETY: the class and its name are valid for the whole program.
        let window = unsafe {
            RegisterClassW(&class); // fails harmlessly when already registered
            CreateWindowExW(
                Default::default(),
                w!("UnmeteredInsert"),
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
        }?;
        Ok(Self(window))
    }

    /// Answers read requests until the target has read or the time is up.
    fn answer(&self, time: Duration) {
        let until = Instant::now() + time;
        while Instant::now() < until && !check(|o| o.read_by_target) {
            self.answer_once();
            sleep(Duration::from_millis(5));
        }
    }

    fn answer_once(&self) {
        let mut message = MSG::default();
        // SAFETY: `message` is writable and dispatched on its own thread.
        unsafe {
            while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
                DispatchMessageW(&message);
            }
        }
    }
}

impl Drop for Owner {
    fn drop(&mut self) {
        // SAFETY: created by `new` on this thread.
        let _ = unsafe { DestroyWindow(self.0) };
        OFFER.set(None);
    }
}

// Pasting itself needs the real clipboard and keyboard, so it is checked by
// hand and not in tests that may run while someone is working.
#[cfg(test)]
mod tests {
    use super::*;

    fn offer(chromium: bool, sent: bool) -> Offer {
        Offer {
            bytes: vec![],
            target_pid: 7,
            read_by_target: false,
            read_by_other: false,
            chromium,
            sent,
            watchers: vec![],
        }
    }

    #[test]
    fn only_the_target_after_ctrl_v_counts() {
        let mut o = offer(false, true);
        o.record(9);
        assert!(!o.read_by_target && o.read_by_other);
        o.record(7);
        assert!(o.read_by_target);
    }

    #[test]
    fn a_program_that_also_reads_early_never_counts() {
        for (chromium, reader) in [(false, 7), (true, 0)] {
            let mut o = offer(chromium, false);
            o.record(reader);
            o.sent = true;
            o.record(reader);
            assert!(!o.read_by_target && o.read_by_other);
        }
    }

    #[test]
    fn anonymous_reads_count_only_for_chromium() {
        for chromium in [false, true] {
            let mut o = offer(chromium, true);
            o.record(0);
            assert_eq!(o.read_by_target, chromium);
        }
    }

    #[test]
    fn programs_are_named_as_they_call_themselves() {
        let windows = std::env::var("SystemRoot").unwrap();
        let name = file_description(&format!(r"{windows}\explorer.exe"));
        assert_eq!(name.as_deref(), Some("Windows Explorer"));
        assert_eq!(file_description("missing.exe"), None);
        assert_eq!(program_name(0), None);
    }

    #[test]
    fn nothing_is_pasted_without_a_window() {
        assert_eq!(ensure_in_front(0), Err(InsertError::FocusMoved));
    }
}
