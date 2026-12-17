# Unmetered Transcribe

A Windows app for private, offline transcription and dictation. Free, open
source, no account and no tracking.

**Version 1.0.0.** The app downloads a speech model, transcribes
audio and video files and microphone recordings, labels who is speaking, exports
TXT, SRT and VTT, and types what you say into other apps.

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
Windows SmartScreen may warn about it on other PCs. It installs for the current user
without administrator rights, closes a running copy first, and keeps the user's data
on updates. The uninstaller deletes that data only if the user asks for it.

`release/PRIVACY.txt` and `release/THIRD_PARTY_LICENSES.txt` are installed with the
app and open from Settings. The privacy text is also `site/privacy/transcribe.html`;
change both. After changing dependencies, write the licences again:

```powershell
pnpm --filter @unmetered/transcribe licenses:write
```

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
- `../../crates/speakers/`: finds out who speaks when. It knows nothing about this
  app, so other apps can use it.
- `../../crates/desktop-core/`: settings, logging, verified downloads and hardware
  detection, for reuse by later desktop apps.

The window may call only the app's own commands and listen for dragged files;
`src-tauri/capabilities/main.json` grants each one. The dictation bar may only
listen and close itself (`overlay.json`). Debug builds
also accept `UNMETERED_TEST_*` variables for the tests. Release builds do not.

## Models

Three Whisper models (MIT), converted by the whisper.cpp project and pinned to one
revision on huggingface.co. The catalog in `crates/transcribe-core/src/models.rs`
fixes each size and SHA-256. A file gets its final name only after both match.

Speaker labels need two more models, 35 MB together: pyannote segmentation 3.0 (MIT)
and WeSpeaker CAM++ (Apache-2.0). They run on the processor.

A download starts only when the user presses Download or Resume. It is the app's
only network access. A lost connection is retried and can be resumed; Cancel
deletes what was received.

## Files

Windows decodes most media, so formats depend on the PC. Checked on Windows 11: MP3,
WAV, M4A, FLAC, WMA, MP4, MOV, MKV, WebM and AVI work. Protected files do not work.
Windows "N" editions need the Media Feature Pack.

The engine itself reads Opus and Vorbis in OGG files, such as voice messages, whatever
the file is called (`crates/transcribe-engine/src/ogg.rs`). FLAC and Speex in OGG files
do not work.

If a file is cut off or damaged, the text before that place is kept and the row says
where it ends. Windows does not report every cut-off file, so some (seen with MP4 and
MKV) end early without this note.

The PC does not go to sleep while a file is transcribed. Closing the app then asks
first, because unfinished files have to be added again.

If the graphics card fails, the processor starts the file again and the app says
so. Cancelling ends the engine process. Page code never sees file paths.

The list is grouped by day, one line per file. Search looks in names and texts.

A transcript can be played: click a time to listen from there, or the text to
correct it. The page asks for the sound by row number (`src-tauri/src/sound.rs`), so
it can reach only files that are in the list. For this, the place of an added file
is saved with its transcript. Transcripts from before 2026-12-16 do not have it. The
web view plays the sound, so its types differ from those that can be transcribed:
WMA and AVI are not played, and neither is a file that was moved.

## Recording

Record uses the microphone chosen in Settings, by default the one chosen in
Windows. If the chosen one is not connected, the app says so and never switches to
another one by itself. A recording stops after at most 12 hours
(about 115 MB per hour). The sound goes straight to disk as a WAV file, so a lost
microphone or a crash keeps everything up to that moment. Recordings without a
transcript are listed on the next start. A bar on every page and the window title
show that a recording is running. Closing the window asks first.

A recording is kept until its row is deleted.

## Dictation

Off until it is turned on in Settings. Then a shortcut (Ctrl+Alt+D unless changed)
works in every app: press it, speak, press it again, or hold it while speaking. A
bar at the bottom of the screen shows that the microphone is on and never takes the
keyboard. Esc cancels. While dictation is on, closing the window leaves the app in
the tray; Quit is in the tray menu.

The text is pasted into the window that was in front when dictation began, and only
if it is still in front. Before that, the app asks Windows (UI Automation) whether
the cursor is in a text field. It reads only the kind and state of the focused
element, never its name or content. If it is clearly not a text field, the text is
only copied and the bar shows its first words. Some programs, such as consoles, do
not say; then the bar says "Pasted" instead of "Inserted". The clipboard is restored once that program has read the
text. Otherwise the text stays on the clipboard. If the clipboard holds something
that could not be restored, it is left alone, and the text is available from the tray
menu. The sound is deleted once it has become text. The last text is kept in memory
only. A dictation ends after 10 minutes.

The speech model is loaded when dictation begins, and finished parts are transcribed
at pauses while the user still speaks. Nothing is inserted before the end.

With a fast graphics card the bar also shows the latest words during speech, unless
that is turned off in Settings. They are guesses, repeated at most every 0.6 s, and
never inserted.

Windows does not let the app insert text into programs that run as administrator.

## Support links

The same three places as in the extensions, from `packages/ui/support.tsx`: a heart
next to the name, a section in Settings, and one prompt after five uses that worked.
Nothing depends on them. Rust opens only the two addresses it knows, in the user's
browser and only after a click. The count stays in the web view's storage.

## Data

Settings: `%APPDATA%\com.unmeteredlabs.transcribe\settings.json`. Models, finished
transcripts, recordings, logs and the web view profile: `%LOCALAPPDATA%\com.unmeteredlabs.transcribe`. Logs hold only
the app's own messages, never audio, transcripts or window titles.

The icon comes from `assets/icon.svg`. After changing it, export a 1024 px
`assets/icon.png` and run `pnpm tauri icon assets/icon.png`; only `icon.ico` and
`icon.png` are used.
