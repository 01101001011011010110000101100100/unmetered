# Unmetered Speak

A Windows app that turns text into speech on your PC. Free, open source, no
account and no tracking. The name is not final.

- 38 ready-made voices. 28 work without a graphics card, 9 follow directions such as
  "whispering" and speak 10 languages.
- Clone a voice from 3 to 20 seconds of sound, for 10 or 20 languages.
- Make a new voice from a description.
- Read whole chapters from TXT, PDF and EPUB files. Stop and continue at any time,
  also after a restart, and correct single parts.

The large models need a graphics card with about 6 GB of memory.

## Develop

Needs the same tools as [Transcribe](../transcribe/README.md), including the
Vulkan SDK for the speech engine, and Git. Run from the
repository root:

```powershell
pnpm install
pnpm --filter @unmetered/speak engine:build    # speech engine, once (about 2 GB of files)
pnpm --filter @unmetered/speak desktop:dev     # app with live reload
pnpm --filter @unmetered/speak desktop:build   # unsigned installer
cargo test --workspace
```

The engine is built in `%USERPROFILE%\.unmetered-engine\speak`. Set `UNMETERED_JOBS`
to use fewer processor cores. After changing dependencies, run `licenses:write`.

End-to-end tests drive the real app. Its windows stay out of sight, silent and never take
the focus, so you can keep using the PC:

```powershell
pnpm --filter @unmetered/speak e2e:build
pnpm --filter @unmetered/speak e2e
```

## Structure

- `src/`: React interface. `src/api.ts` is the only file that calls Rust.
- `src-tauri/`: window, commands and settings. The window may call only the app's
  own commands (`capabilities/main.json`). `src/books/` reads TXT, PDF (pdf.js) and
  EPUB files.
- `../../crates/speak-core/`: models, voices, own voices, results and saving as MP3.
- `../../crates/pronounce/`: turns English text into sounds. Our own, so that the app
  does not need eSpeak NG (GPL-3.0).
- `../../crates/speak-engine/`: a separate program that runs the voices with
  [audio.cpp](https://github.com/0xShug0/audio.cpp) on Vulkan or the processor. It
  ends when the app does. `speak-protocol` holds its messages.
- `../../crates/desktop-core/`: downloads, settings, logs, recording and running engines,
  shared with Transcribe.

## Models

Seven models, pinned to one revision on huggingface.co with their size and SHA-256
(`crates/speak-core/src/models.rs`). A download starts only when the user presses
Download or Resume. It is the app's only network access.

Models are in `%LOCALAPPDATA%\com.unmeteredlabs.speak\models`. Every version of the
app uses this folder, so each model is downloaded only once. The uninstaller deletes
it only if the user asks for that. Settings are in `%APPDATA%\com.unmeteredlabs.speak`.
