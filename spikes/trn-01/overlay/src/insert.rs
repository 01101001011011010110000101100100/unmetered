//! Windows focus checks and text insertion.
use std::{thread::sleep, time::Duration};
use windows::Win32::{
    Foundation::HWND,
    UI::{
        Input::KeyboardAndMouse::*,
        WindowsAndMessaging::{GetForegroundWindow, GetWindowTextW},
    },
};

pub type Res<T> = Result<T, String>;

pub fn foreground() -> isize {
    unsafe { GetForegroundWindow().0 as isize }
}

pub fn title(hwnd: isize) -> String {
    let mut buf = [0u16; 512];
    let n = unsafe { GetWindowTextW(HWND(hwnd as *mut _), &mut buf) };
    String::from_utf16_lossy(&buf[..n as usize])
}

fn key(vk: u16, scan: u16, flags: KEYBD_EVENT_FLAGS) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: VIRTUAL_KEY(vk),
                wScan: scan,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

pub fn send(inputs: &[INPUT]) -> Res<()> {
    let n = unsafe { SendInput(inputs, size_of::<INPUT>() as i32) };
    if n as usize == inputs.len() {
        Ok(())
    } else {
        Err(format!("SendInput accepted {n} of {}", inputs.len()))
    }
}

pub fn chord(keys: &[VIRTUAL_KEY]) -> Res<()> {
    let down = keys.iter().map(|k| key(k.0, 0, KEYBD_EVENT_FLAGS(0)));
    let up = keys.iter().rev().map(|k| key(k.0, 0, KEYEVENTF_KEYUP));
    send(&down.chain(up).collect::<Vec<_>>())
}

/// Held shortcut modifiers would turn inserted text into commands.
pub fn wait_modifiers_released() -> Res<()> {
    for _ in 0..200 {
        let held = [VK_CONTROL, VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN]
            .iter()
            .any(|k| unsafe { GetAsyncKeyState(i32::from(k.0)) } < 0);
        if !held {
            return Ok(());
        }
        sleep(Duration::from_millis(10));
    }
    Err("modifier keys still held".into())
}

/// Test tuning only: lets the runner compare timings without rebuilding.
pub fn tune(name: &str, default: u64) -> u64 {
    std::env::var(name)
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(default)
}

pub fn ensure_target(target: isize) -> Res<()> {
    if foreground() == target {
        Ok(())
    } else {
        Err("focus moved; nothing more was inserted".into())
    }
}

pub fn type_unicode(target: isize, text: &str) -> Res<()> {
    let units: Vec<u16> = text.encode_utf16().collect();
    for chunk in units.chunks(tune("TRN_CHUNK", 32) as usize) {
        ensure_target(target)?;
        let inputs: Vec<INPUT> = chunk
            .iter()
            .flat_map(|&u| {
                [
                    key(0, u, KEYEVENTF_UNICODE),
                    key(0, u, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP),
                ]
            })
            .collect();
        send(&inputs)?;
        sleep(Duration::from_millis(tune("TRN_PACE_MS", 5)));
    }
    Ok(())
}
