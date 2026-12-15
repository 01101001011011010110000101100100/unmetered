//! TRN-01 risk test: a Tauri overlay that never takes focus, plus insertion
//! into the previously focused window. Canned text stands in for speech.
//! Usage: trn01-overlay manual <type|paste>   (Ctrl+Alt+F9 inserts the sample)
//!        trn01-overlay <title marker> <type|paste> <result.json> [move-focus] [save]
mod insert;
mod paste;

use insert::*;
use serde_json::{Value, json};
use std::{
    sync::{Mutex, mpsc},
    thread::{sleep, spawn},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use windows::Win32::{
    Foundation::{CloseHandle, HWND, LPARAM, POINT},
    System::Threading::*,
    UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};
use windows::core::{BOOL, PWSTR};

const TEXT: &str = "Unmetered test: caf\u{e9}, \u{645}\u{631}\u{62d}\u{628}\u{627}, \u{65e5}\u{672c}\u{8a9e}, \u{1f399} done.";

fn find(marker: &str) -> Option<isize> {
    unsafe extern "system" fn each(hwnd: HWND, data: LPARAM) -> BOOL {
        let out = unsafe { &mut *(data.0 as *mut (String, Option<isize>)) };
        if unsafe { IsWindowVisible(hwnd) }.as_bool() && title(hwnd.0 as isize).contains(&out.0) {
            out.1 = Some(hwnd.0 as isize);
            return BOOL(0);
        }
        BOOL(1)
    }
    let mut data = (marker.to_owned(), None);
    let _ = unsafe { EnumWindows(Some(each), LPARAM(&raw mut data as isize)) };
    data.1
}

fn exe_of(pid: u32) -> String {
    if pid == 0 {
        return "unknown (no window)".into();
    }
    let mut buf = [0u16; 512];
    let mut len = buf.len() as u32;
    unsafe {
        let Ok(p) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return format!("pid {pid}");
        };
        let ok =
            QueryFullProcessImageNameW(p, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len);
        let _ = CloseHandle(p);
        if ok.is_err() {
            return format!("pid {pid}");
        }
    }
    let path = String::from_utf16_lossy(&buf[..len as usize]);
    format!("{} pid {pid}", path.rsplit('\\').next().unwrap_or_default())
}

/// Test setup only: brings the window the runner launched to the front.
fn focus(hwnd: isize) -> bool {
    for _ in 0..10 {
        let _ = chord(&[VK_MENU]);
        let _ = unsafe { SetForegroundWindow(HWND(hwnd as *mut _)) };
        sleep(Duration::from_millis(200));
        if foreground() == hwnd {
            // The lone Alt press can leave a menu bar active.
            let _ = chord(&[VK_ESCAPE]);
            sleep(Duration::from_millis(200));
            return foreground() == hwnd;
        }
    }
    false
}

fn probe(
    app: &AppHandle,
    rx: &mpsc::Receiver<isize>,
    marker: &str,
    method: &str,
    move_focus: bool,
    save: bool,
) -> Res<Value> {
    let start = Instant::now();
    let target = loop {
        if let Some(h) = find(marker) {
            break h;
        }
        if start.elapsed() > Duration::from_secs(30) {
            return Err("target window not found".into());
        }
        sleep(Duration::from_millis(200));
    };
    sleep(Duration::from_millis(2500));
    if !focus(target) {
        return Err("could not focus the test target".into());
    }
    chord(&[VK_CONTROL, VK_MENU, VK_F9])?;
    let captured = rx
        .recv_timeout(Duration::from_secs(3))
        .map_err(|_| "global shortcut did not fire")?;
    let overlay = app.get_webview_window("overlay").ok_or("no overlay")?;
    let t = Instant::now();
    overlay.show().map_err(|e| e.to_string())?;
    let show_ms = t.elapsed().as_millis() as u64;
    sleep(Duration::from_millis(500));
    let after_show = foreground() == target;

    // A real click on the overlay must not take focus either.
    let pos = overlay.outer_position().map_err(|e| e.to_string())?;
    let size = overlay.outer_size().map_err(|e| e.to_string())?;
    let (x, y) = (
        pos.x + size.width as i32 / 2,
        pos.y + size.height as i32 / 2,
    );
    let hwnd = overlay.hwnd().map_err(|e| e.to_string())?.0 as isize;
    let ex_style = unsafe { GetWindowLongPtrW(HWND(hwnd as *mut _), GWL_EXSTYLE) } as u32;
    let mut old = POINT::default();
    let _ = unsafe { GetCursorPos(&mut old) };
    let _ = unsafe { SetCursorPos(x, y) };
    sleep(Duration::from_millis(100));
    let under = unsafe { GetAncestor(WindowFromPoint(POINT { x, y }), GA_ROOT) }.0 as isize;
    let clicked = under == hwnd;
    if clicked {
        let mouse = |f| INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dwFlags: f,
                    ..Default::default()
                },
            },
        };
        send(&[mouse(MOUSEEVENTF_LEFTDOWN), mouse(MOUSEEVENTF_LEFTUP)])?;
    }
    sleep(Duration::from_millis(300));
    let after_click = foreground() == target;
    let _ = unsafe { SetCursorPos(old.x, old.y) };

    if move_focus {
        let other = unsafe { FindWindowW(windows::core::w!("Shell_TrayWnd"), None) }
            .map_err(|e| e.to_string())?;
        focus(other.0 as isize);
    }
    wait_modifiers_released()?;
    let t = Instant::now();
    let before = paste::contents()?;
    let mut outcome = None;
    let inserted = if method == "paste" {
        paste::paste(captured, TEXT).map(|o| outcome = Some(format!("{o:?}")))
    } else {
        type_unicode(captured, TEXT)
    };
    let insert_ms = t.elapsed().as_millis() as u64;
    let reads: Vec<String> = paste::reads(t)
        .iter()
        .map(|(ms, pid)| format!("{ms}ms {}", exe_of(*pid)))
        .collect();
    let clipboard_kept = paste::contents()? == before;
    if outcome.as_deref() == Some("LeftOnClipboard") {
        sleep(Duration::from_secs(5)); // let the frozen target catch up first
        paste::put_back(&before)?;
    }
    sleep(Duration::from_millis(500));
    // Lets the runner verify editors by reading the file they saved.
    if save && foreground() == target {
        chord(&[VK_CONTROL, VK_S])?;
        sleep(Duration::from_millis(800));
    }
    Ok(
        json!({"title": title(target), "capturedTarget": captured == target, "showMs": show_ms,
        "noActivateStyle": ex_style & WS_EX_NOACTIVATE.0 != 0, "focusKeptOnShow": after_show,
        "overlayClicked": clicked, "focusKeptOnClick": after_click, "insertMs": insert_ms,
        "insertError": inserted.err(), "outcome": outcome, "reads": reads, "clipboardKept": clipboard_kept, "expected": TEXT}),
    )
}

/// Lets a person test any app: each shortcut press inserts the sample text.
fn manual(app: &AppHandle, rx: &mpsc::Receiver<isize>, method: &str) {
    println!("Click into a text field and press Ctrl+Alt+F9. Close this window to stop.");
    println!("Method: {method}. Expected text: the sample sentence ending in \"done.\"");
    for target in rx {
        let overlay = app.get_webview_window("overlay");
        if let Some(o) = &overlay {
            let _ = o.show();
        }
        let result = wait_modifiers_released().and_then(|()| {
            if method == "paste" {
                paste::paste(target, TEXT).map(|o| format!("{o:?}"))
            } else {
                type_unicode(target, TEXT).map(|()| "Typed".into())
            }
        });
        // Report the outcome only; window titles and content stay private.
        match result {
            Ok(outcome) => println!("{outcome}"),
            Err(e) => println!("Not inserted: {e}"),
        }
        sleep(Duration::from_millis(600));
        if let Some(o) = &overlay {
            let _ = o.hide();
        }
    }
}

fn main() {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    let by_hand = args.len() == 2 && args[0] == "manual";
    if by_hand {
        args.push(String::new());
    }
    let [marker, method, out, rest @ ..] = args.as_slice() else {
        eprintln!(
            "usage: trn01-overlay <title marker> <type|paste> <result.json> [move-focus] [save]"
        );
        std::process::exit(2);
    };
    let (marker, method, out) = (marker.clone(), method.clone(), out.clone());
    let move_focus = rest.iter().any(|a| a == "move-focus");
    let save = rest.iter().any(|a| a == "save");
    let (tx, rx) = mpsc::channel();
    let tx = Mutex::new(tx);
    tauri::Builder::default()
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |_, _, event| {
                    if event.state() == ShortcutState::Pressed {
                        let _ = tx.lock().unwrap().send(foreground());
                    }
                })
                .build(),
        )
        .setup(move |app| {
            app.global_shortcut().register("ctrl+alt+F9")?;
            WebviewWindowBuilder::new(app, "overlay", WebviewUrl::default())
                .inner_size(240.0, 72.0)
                .position(40.0, 40.0)
                .decorations(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .focusable(false)
                .focused(false)
                .visible(false)
                .build()?;
            let app = app.handle().clone();
            spawn(move || {
                if by_hand {
                    return manual(&app, &rx, &method);
                }
                let result = probe(&app, &rx, &marker, &method, move_focus, save)
                    .unwrap_or_else(|e| json!({"error": e}));
                let _ = std::fs::write(&out, result.to_string());
                app.exit(0);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("tauri failed");
}
