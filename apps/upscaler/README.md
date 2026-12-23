# Unmetered Upscaler

A Windows app that makes images 2 or 4 times larger and sharper on your PC. Free, open
source, no account and no tracking.

- Three models: Fast (comes with the app), Photo and Drawing (downloaded in the app).
- Works through whole folders. Goes on after broken files and after a restart, and never
  replaces a file.
- Compare before and after with a movable line, zoom to single pixels.
- Save as PNG or JPEG. Transparency is kept in PNG files. Photos keep their date, camera
  and lens, but not the place.
- Uses the graphics card, or the processor without one.

The app guesses fine detail. Do not use it to recognise a face or to read a number plate.

## Develop

Needs the same tools as [Transcribe](../transcribe/README.md), without the Vulkan SDK,
and Git. Run from the repository root:

```powershell
pnpm install
pnpm --filter @unmetered/upscaler engine:build    # image engine, once
pnpm --filter @unmetered/upscaler engine:test
pnpm --filter @unmetered/upscaler desktop:dev     # app with live reload
pnpm --filter @unmetered/upscaler desktop:build   # unsigned installer
cargo test --workspace
```

The engine is built in `%USERPROFILE%\.unmetered-engine\upscaler`. Set `UNMETERED_JOBS`
to use fewer processor cores. After changing dependencies, run `licenses:write`.

End-to-end tests drive the real app with a stand-in engine. Its windows stay out of sight:

```powershell
pnpm --filter @unmetered/upscaler e2e:build
pnpm --filter @unmetered/upscaler e2e
```

## Structure

- `src/`: React interface. `src/api.ts` is the only file that calls Rust.
- `src-tauri/`: window, commands and settings. The window may call only the app's own
  commands (`capabilities/main.json`).
- `../../crates/upscale-core/`: models, the open image and its result, and the queue.
- `../../crates/upscale-engine/`: a separate program that enlarges images with
  [ncnn](https://github.com/Tencent/ncnn). It ends when the app does.
  `upscale-protocol` holds its messages.
- `models/`: the Fast model, as published by
  [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) (BSD-3-Clause). Models are pinned
  with their size and SHA-256. The app reads only numbers from them, never code.
