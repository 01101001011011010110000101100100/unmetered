# Unmetered Transcribe

A Windows app for private, offline transcription and dictation. Free, open
source, no account and no tracking.

**Early development (0.1.0).** This version is the app's foundation: the window,
navigation, theme, local settings and error logs. It cannot transcribe yet.
Speech models, audio files, recording and dictation follow.

## Develop

Needs Node and pnpm as in the root README, Rust through
[rustup](https://rustup.rs) (the version in `rust-toolchain.toml` installs
itself) and the Visual Studio C++ Build Tools. Run from the repository root:

```powershell
pnpm install
pnpm --filter @unmetered/transcribe desktop:dev     # app with live reload
pnpm --filter @unmetered/transcribe desktop:build   # unsigned installer
cargo test --workspace
```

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
- `../../crates/desktop-core/`: settings storage and logging, for reuse by later
  desktop apps.

The window may call four commands only (`app_info`, `get_settings`, `set_theme`,
`open_logs`); `src-tauri/capabilities/main.json` grants each one. Debug builds
also accept `UNMETERED_TEST_*` variables for the tests. Release builds do not.

## Data

Settings: `%APPDATA%\com.unmeteredlabs.transcribe\settings.json`. Logs and the
web view profile: `%LOCALAPPDATA%\com.unmeteredlabs.transcribe`. Logs hold only
the app's own messages, never audio, transcripts or window titles.

The icon comes from `assets/icon.svg`. After changing it, export a 1024 px
`assets/icon.png` and run `pnpm tauri icon assets/icon.png`; only `icon.ico` and
`icon.png` are used.
