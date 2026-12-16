# Unmetered Transcribe

A Windows app for private, offline transcription and dictation. Free, open
source, no account and no tracking.

**Early development (0.1.0).** The app downloads a speech model, transcribes
audio and video files, and exports TXT, SRT and VTT. Recording and dictation
follow.

## Develop

Needs Node and pnpm as in the root README, Rust through
[rustup](https://rustup.rs) (the version in `rust-toolchain.toml` installs
itself) and the Visual Studio C++ Build Tools. Run from the repository root:

```powershell
pnpm install
pnpm --filter @unmetered/transcribe desktop:dev     # app with live reload
pnpm --filter @unmetered/transcribe engine:build    # speech engines, once
pnpm --filter @unmetered/transcribe desktop:build   # unsigned installer
cargo test --workspace
```

`engine:build` also needs CMake, LLVM and the Vulkan SDK. Without the engines the
app runs, but files fail with an explanation.

The installer is written to `target/release/bundle/nsis/`. It is not signed, so
Windows SmartScreen may warn about it on other PCs.

End-to-end tests drive the real app, so its window opens and closes repeatedly.
Close any running copy first:

```powershell
pnpm --filter @unmetered/transcribe e2e:build
pnpm --filter @unmetered/transcribe e2e
```

## Structure

- `src/`: React interface. `src/api.ts` is the only file that calls Rust.
- `src-tauri/`: the app itself: window, commands and settings.
- `../../crates/transcribe-core/`: models, the file queue, saved transcripts and
  exports.
- `../../crates/transcribe-engine/`: the speech engine, a separate process for each
  file. It reads media through Windows and runs whisper.cpp. Built twice: for the
  processor and for graphics cards (Vulkan).
- `../../crates/transcribe-protocol/`: the messages between the two.
- `../../crates/desktop-core/`: settings, logging, verified downloads and hardware
  detection, for reuse by later desktop apps.

The window may call only the app's own commands and listen for dragged files;
`src-tauri/capabilities/main.json` grants each one. Debug builds
also accept `UNMETERED_TEST_*` variables for the tests. Release builds do not.

## Models

Three Whisper models (MIT), converted by the whisper.cpp project and pinned to one
revision on huggingface.co. The catalog in `crates/transcribe-core/src/models.rs`
fixes each size and SHA-256. A file gets its final name only after both match.

A download starts only when the user presses Download or Resume. It is the app's
only network access. A lost connection is retried and can be resumed; Cancel
deletes what was received.

## Files

Windows decodes the media, so formats depend on the PC. Checked on Windows 11: MP3,
WAV, M4A, FLAC, WMA, MP4, MOV, MKV, WebM and AVI work. OGG and Opus files were
refused there. Protected files do not work. Windows "N" editions need the Media Feature Pack.

If the graphics card fails, the processor starts the file again and the app says
so. Cancelling ends the engine process. Page code never sees file paths.

## Recording

Record uses the default microphone in Windows and stops after at most 12 hours
(about 115 MB per hour). The sound goes straight to disk as a WAV file, so a lost
microphone or a crash keeps everything up to that moment. Recordings without a
transcript are listed on the next start. A bar on every page and the window title
show that a recording is running. Closing the window asks first.

A recording is kept until its row is deleted.

## Data

Settings: `%APPDATA%\com.unmeteredlabs.transcribe\settings.json`. Models, finished
transcripts, recordings, logs and the web view profile: `%LOCALAPPDATA%\com.unmeteredlabs.transcribe`. Logs hold only
the app's own messages, never audio, transcripts or window titles.

The icon comes from `assets/icon.svg`. After changing it, export a 1024 px
`assets/icon.png` and run `pnpm tauri icon assets/icon.png`; only `icon.ico` and
`icon.png` are used.
