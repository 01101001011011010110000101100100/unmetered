# TRN-01: Unmetered Transcribe risk test

Throwaway code that answers two questions before the app is built: does local
Whisper run well on AMD GPUs and CPUs, and can an overlay insert text into other
apps safely? Not shipped. Measured 2026-12-15 on a Ryzen 5 5600G, Radeon RX 7600,
20 GB RAM, Windows 11; whisper-rs 0.16.0, Tauri 2.13.1.

## Engine: go

Times real time (higher is faster). Word error rate (WER) on 481 s of LibriSpeech
dev-clean, English read speech; noisy or accented audio will be worse.

| Model | Download | WER | RX 7600 | Integrated GPU | CPU, 6 threads | RAM on CPU |
|---|---|---|---|---|---|---|
| base | 148 MB | 9.0% | 131x | 36x | 15x | 0.27 GB |
| small | 488 MB | 4.4% | 70x | 14x | 4.8x | 0.68 GB |
| large-v3-turbo q5_0 | 574 MB | 3.5% | 51x | 5.2x | 1.2x | not measured |
| large-v3-turbo q8_0 | 874 MB | 3.0% | 53x | 4.5x | 1.2x | 1.08 GB |

RX 7600 figures use 481 s of audio, the others 120 s. Corrupt and truncated models
exit with an error. NVIDIA, Intel, large-v3 and a GPU driver crash are NOT TESTED.

## Dictation: go, except Notepad

`run-overlay.ps1` opens isolated windows and checks what arrives. The last code
passed 8 cases in each of two paste runs. Cases: Chrome, VS Code, a Win32 text box,
the same box frozen, hung, read-only or with a clipboard watcher, and focus moving away.

- The overlay never took focus, even when clicked (`focusable(false)`).
- A fixed-delay clipboard restore is unsafe: a busy app pasted the old clipboard.
  `overlay/src/paste.rs` uses delayed rendering and restores only after the target
  reads. Without a confirmed read, the dictated text stays on the clipboard.
- Cost: about 230 ms per paste. Direct typing takes about 13 ms.
- Notepad 11.2609 FAILED with both methods (before the paste fix; not retested).
  It was restoring about 150 tabs, so load may be the cause. It cannot be isolated
  from the user's tabs: retest in Windows Sandbox or a separate account.
- Word (unlicensed, read-only), elevated windows and real speech: NOT TESTED.

## Requirements for the app

- An invalid GPU index silently falls back to CPU. Check the device actually used.
- Ship separate CPU and Vulkan workers (1.4 MB and 57 MB). The Vulkan one links
  `vulkan-1.dll`, so it will not start on PCs without it.
- Build with `GGML_NATIVE=OFF`; this build needs AVX2, so older CPUs need a variant.
- The Vulkan build needs a short target path and Ninja (see `build-engine.cmd`).
- Never restore the clipboard on a timer, and clear the pending text before closing
  the owner window, or Windows writes it over the restored clipboard.

## Run

```powershell
.\build-engine.cmd
cargo build --release -p trn01-overlay
cargo test --release -p trn01-overlay
.\run-overlay.ps1            # takes over focus for about 4 minutes
.\try-dictation.cmd          # by hand: click into any app, press Ctrl+Alt+F9
node bench.mjs <models folder>
```
