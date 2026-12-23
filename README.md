<div align="center">

<img src="site/assets/mark.svg" width="88" height="88" alt="Unmetered Labs" />

# Unmetered Labs

### Good software. No strings attached.

If your own computer can do it, you shouldn't have to pay for it.<br />
Free, open-source desktop apps and browser extensions that run on your device.<br />
No accounts · no uploads · no daily limits · no tracking.

[![CI](https://github.com/01101001011011010110000101100100/unmetered/actions/workflows/ci.yml/badge.svg)](https://github.com/01101001011011010110000101100100/unmetered/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/01101001011011010110000101100100/unmetered?color=a3e635&labelColor=101217)](https://github.com/01101001011011010110000101100100/unmetered/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-a3e635?labelColor=101217)](LICENSE)
![Windows](https://img.shields.io/badge/desktop-Windows-a3e635?labelColor=101217)
![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-a3e635?labelColor=101217)

[**Desktop apps**](#desktop-apps) ·
[**Chrome extensions**](#chrome-extensions) ·
[**Website**](https://unmeteredlabs.com/) ·
[**Download**](https://github.com/01101001011011010110000101100100/unmetered/releases) ·
[**Privacy**](#privacy) ·
[**Build from source**](#build-from-source)

</div>

---

|     | Desktop apps | Chrome extensions |
| --- | --- | --- |
| **For** | Work that needs your whole PC | Work inside your browser |
| **Products** | [Voice](apps/voice/README.md) · [Transcribe](apps/transcribe/README.md) · [Upscaler](apps/upscaler/README.md) | [Tables](apps/tables/README.md) · [Inspect](apps/inspect/README.md) · [PDF](apps/pdf/README.md) · [Focus](apps/focus/README.md) |
| **Runs on** | Windows | Chrome 121 or newer |
| **Status** | Version 1.0.0 | Version 1.0.1. **[Tables](https://chromewebstore.google.com/detail/unmetered-tables/hibiibjlcojoljdflegfkncbcagioaco) and [Inspect](https://chromewebstore.google.com/detail/unmetered-inspect/aodefeheoeleggiglialkpappjdlpmne) are on the Chrome Web Store**, PDF and Focus are coming soon |

## Desktop apps

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="apps/voice/src-tauri/icons/icon.png" width="72" height="72" align="left" alt="" />
      <h3>Unmetered Voice</h3>
      <p>Turns text into speech on your PC, offline. Choose from 38 voices, clone one from a few seconds of sound, or describe a new one. Open TXT, PDF and EPUB files to listen to whole books, then save as WAV or MP3.</p>
      <p>The installer is only 15 MB. The small model runs on any PC. Larger ones use your graphics card through Vulkan, made for AMD, NVIDIA and Intel (tested on AMD so far).</p>
      <p><sub><b>Internet</b> only to download a model, when you ask for it</sub><br />
      <a href="apps/voice/README.md">Read more →</a></p>
    </td>
    <td width="50%" valign="top">
      <img src="apps/voice/assets/screenshot.png" alt="The Voice window with a text, the chosen voice and finished speeches" />
    </td>
  </tr>
</table>

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="apps/transcribe/src-tauri/icons/icon.png" width="72" height="72" align="left" alt="" />
      <h3>Unmetered Transcribe</h3>
      <p>Turns speech into text on your PC, offline. Add audio, video or voice messages, or record your microphone. Label who is speaking, search, play and correct the text, then save it as TXT, SRT or VTT. Or dictate straight into other apps with <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>D</kbd>.</p>
      <p>The installer is only 9 MB. Three Whisper speech models to choose from, from fast to most accurate. A graphics card makes it faster but is not needed.</p>
      <p><sub><b>Internet</b> only to download a model, when you ask for it</sub><br />
      <a href="apps/transcribe/README.md">Read more →</a></p>
    </td>
    <td width="50%" valign="top">
      <img src="apps/transcribe/assets/screenshot.png" alt="The Transcribe window with a list of transcribed files" />
    </td>
  </tr>
</table>

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="apps/upscaler/src-tauri/icons/icon.png" width="72" height="72" align="left" alt="" />
      <h3>Unmetered Upscaler</h3>
      <p>Makes images 2 or 4 times larger and sharper on your PC, offline. Compare before and after with a movable line, or let it work through a whole folder. Never replaces a file.</p>
      <p>The installer is only 10 MB, with one model included. Two more are made for photos and for drawings. A graphics card makes it faster but is not needed.</p>
      <p><sub><b>Internet</b> only to download a further model, when you ask for it</sub><br />
      <a href="apps/upscaler/README.md">Read more →</a></p>
    </td>
    <td width="50%" valign="top">
      <img src="apps/upscaler/assets/screenshot.png" alt="The Upscaler window with a drawing, blurry on the left of a line and sharp on the right" />
    </td>
  </tr>
</table>

> [!NOTE]
> Get the installers from the
> [Upscaler 1.0.0 release](https://github.com/01101001011011010110000101100100/unmetered/releases/tag/upscaler-v1.0.0), the
> [Voice 1.0.0 release](https://github.com/01101001011011010110000101100100/unmetered/releases/tag/voice-v1.0.0)
> and the [Transcribe 1.0.0 release](https://github.com/01101001011011010110000101100100/unmetered/releases/tag/transcribe-v1.0.0).
> They are not signed yet, so Windows may warn about an unknown publisher: choose
> **More info**, then **Run anyway**.

## Chrome extensions

**Tables and Inspect are on the Chrome Web Store.** PDF and Focus are coming
soon. You can download all four from GitHub and install them by hand, as
described [below](#install-an-extension).

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="apps/tables/public/icon/128.png" width="72" height="72" align="left" alt="" />
      <h3>Unmetered Tables</h3>
      <p>Finds tables on the page you're viewing and lets you clean them up: sort, filter, dedupe, find and replace, undo. Captures tables that span several pages and exports CSV, TSV, Excel, JSON or Markdown.</p>
      <p><sub><b>Permissions</b> <code>activeTab</code> <code>scripting</code> <code>storage</code></sub><br />
      <a href="https://chromewebstore.google.com/detail/unmetered-tables/hibiibjlcojoljdflegfkncbcagioaco"><b>Add to Chrome</b></a> · <a href="https://github.com/01101001011011010110000101100100/unmetered/releases/download/v1.0.1/unmeteredtables-1.0.1-chrome.zip">Download from GitHub</a> ·
      <a href="apps/tables/README.md">Read more →</a></p>
    </td>
    <td width="50%" valign="top">
      <img src="apps/inspect/public/icon/128.png" width="72" height="72" align="left" alt="" />
      <h3>Unmetered Inspect</h3>
      <p>Inspects any page's design: box model, matched CSS, copy as CSS/Tailwind/React, full color palette and typography with exports, asset downloads and ZIP, and a WCAG contrast audit. Opens with <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>C</kbd>.</p>
      <p><sub><b>Permissions</b> <code>activeTab</code> <code>scripting</code> <code>storage</code> <code>downloads</code></sub><br />
      <a href="https://chromewebstore.google.com/detail/unmetered-inspect/aodefeheoeleggiglialkpappjdlpmne"><b>Add to Chrome</b></a> · <a href="https://github.com/01101001011011010110000101100100/unmetered/releases/download/v1.0.1/unmeteredinspect-1.0.1-chrome.zip">Download from GitHub</a> ·
      <a href="apps/inspect/README.md">Read more →</a></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="apps/pdf/public/icon/128.png" width="72" height="72" align="left" alt="" />
      <h3>Unmetered PDF</h3>
      <p>A full PDF toolkit in a browser tab: merge, organize, split, compress, images ↔ PDF, edit and sign, fill forms, watermark, page numbers, metadata, and a viewer with search.</p>
      <p><sub><b>Permissions</b> none</sub><br />
      <a href="https://github.com/01101001011011010110000101100100/unmetered/releases/download/v1.0.1/unmeteredpdf-1.0.1-chrome.zip">Download from GitHub</a> ·
      <a href="apps/pdf/README.md">Read more →</a></p>
    </td>
    <td width="50%" valign="top">
      <img src="apps/focus/public/icon/128.png" width="72" height="72" align="left" alt="" />
      <h3>Unmetered Focus</h3>
      <p>Blocks distracting sites by domain, path or keyword with unlimited lists, named schedules, a Pomodoro timer, a calm blocked page, unblock friction, locks and an optional password, plus local stats. Toggle with <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd>.</p>
      <p><sub><b>Permissions</b> <code>declarativeNetRequest</code> <code>webNavigation</code> <code>storage</code> <code>alarms</code> <code>notifications</code> <code>offscreen</code></sub><br />
      <a href="https://github.com/01101001011011010110000101100100/unmetered/releases/download/v1.0.1/unmeteredfocus-1.0.1-chrome.zip">Download from GitHub</a> ·
      <a href="apps/focus/README.md">Read more →</a></p>
    </td>
  </tr>
</table>

> [!NOTE]
> All four are at version **1.0.1**. PDF and Focus are not on the Chrome Web
> Store yet: install them from a release zip or from source.

### Install an extension

From the Chrome Web Store (updates itself):
[Tables](https://chromewebstore.google.com/detail/unmetered-tables/hibiibjlcojoljdflegfkncbcagioaco) ·
[Inspect](https://chromewebstore.google.com/detail/unmetered-inspect/aodefeheoeleggiglialkpappjdlpmne)

From GitHub, for all four (does not update itself):

1. Download the zip for the extension you want from the
   [latest release](https://github.com/01101001011011010110000101100100/unmetered/releases/latest)
   and unzip it. `SHA256SUMS.txt` lists the checksums.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the unzipped folder.
4. Pin it from the puzzle-piece menu and click its toolbar button.

Chrome 121 or newer is required.

## Privacy

| | |
| --- | --- |
| 🖥️ **On-device** | Your data is processed on your computer. No backend, no account, no analytics, ads or affiliate code. |
| 🎙️ **Nothing overheard** | Transcribe uses the microphone only while you record or dictate, Voice only while you record a voice sample, and both show it. Audio and text never leave the PC. |
| 👆 **Only when asked** | Tables and Inspect read a page **only after you click** their toolbar button (`activeTab`). Neither has blanket access to all websites. |
| 🔒 **No permissions** | PDF requests no permissions at all, and its page blocks every network request. |
| 🚫 **Built-in blocking** | Focus blocks sites with Chrome's own rule engine (`declarativeNetRequest`) and uses `webNavigation` only to show its blocked page. No host access, no page content, no network requests; lists, schedules and stats never leave the device. |
| 📦 **All code bundled** | No CDN scripts, no `eval`, no code downloaded later. Models are data, and checked before use. |

Privacy policies: [Voice](apps/voice/release/PRIVACY.txt) ·
[Transcribe](apps/transcribe/release/PRIVACY.txt) ·
[Upscaler](apps/upscaler/release/PRIVACY.txt) ·
[Tables](apps/tables/release/PRIVACY.md) ·
[Inspect](apps/inspect/release/PRIVACY.md) ·
[PDF](apps/pdf/release/PRIVACY.md) · [Focus](apps/focus/release/PRIVACY.md).
The same policies are published as web pages in [`site/privacy/`](site/privacy/)
(`https://unmeteredlabs.com/privacy/tables.html`, `inspect.html`, `pdf.html`, `focus.html`,
`transcribe.html`, `voice.html`, `upscaler.html`); use those URLs as the privacy policy link in each Chrome Web
Store listing. Keep the text and HTML versions in step when either changes.

## Build from source

This builds the extensions. For the desktop apps, which also need Rust, see the READMEs of
[Transcribe](apps/transcribe/README.md#develop) and [Voice](apps/voice/README.md#develop).

You need [Node.js 24.20.0](https://nodejs.org/) and
[pnpm 11.25.0](https://pnpm.io/installation) (`corepack enable` sets up the
right pnpm from `package.json`).

```sh
git clone https://github.com/01101001011011010110000101100100/unmetered.git
cd unmetered
pnpm install --frozen-lockfile
pnpm build
```

Then **Load unpacked** one of `apps/tables`, `apps/inspect`, `apps/pdf` or
`apps/focus` + `/.output/chrome-mv3`.

<details>
<summary><b>Development commands</b></summary>

```sh
pnpm lint              # ESLint
pnpm format:check      # Prettier
pnpm typecheck         # TypeScript (every app)
pnpm test              # Vitest unit tests (every app)
pnpm build             # Production builds → apps/<app>/.output/chrome-mv3
cargo test --workspace # Rust tests (desktop apps)

pnpm --filter @unmetered/<app> dev    # Dev build with reload (tables | inspect | pdf | focus)
pnpm --filter @unmetered/<app> zip    # Store ZIP → apps/<app>/.output/*.zip
pnpm --filter @unmetered/<app> e2e    # Playwright tests against the build
```

The end-to-end tests need a build and Playwright's Chromium, installed once with
`pnpm exec playwright install chromium`. On Windows with `core.autocrlf=true`,
`pnpm format:check` reports line-ending differences only; `pnpm exec prettier
--check --end-of-line auto .` checks formatting regardless of line endings.

</details>

<details>
<summary><b>Icons</b></summary>

Each extension's icon artwork lives in `apps/<app>/assets/icon.png` (512 px,
transparent). `python -I scripts/icons.py` regenerates the toolbar and store
sizes in `public/icon/` and the landing-page WebP from it; pass
`<app>=<image>` to import new artwork. It needs Pillow and is a maintainer
tool only, not part of any bundle.

</details>

<details>
<summary><b>Repository layout</b></summary>

```
apps/
  voice/      Unmetered Voice desktop app (Tauri)
  transcribe/ Unmetered Transcribe desktop app (Tauri; src-tauri/ is the Rust part)
  upscaler/   Unmetered Upscaler desktop app (Tauri)
  tables/     Unmetered Tables extension
  inspect/    Unmetered Inspect extension
  pdf/        Unmetered PDF extension
  focus/      Unmetered Focus extension
    entrypoints/   Extension entry points (background, popup, pages)
    src/core/      Pure, unit-tested logic
    tests/         Vitest tests (fixtures are generated, never real user data)
    e2e/           Playwright tests that load the production build
    release/       Privacy policy and third-party licenses
crates/            Rust code of the desktop apps, including the speech engines
packages/
  ui/              Shared React components and theme helpers
  design-tokens/   Shared colors, spacing and type tokens
scripts/           Maintainer tools (icon generation)
site/              Website, unmeteredlabs.com (static, deployed to GitHub Pages)
.github/workflows/ CI, Pages deploy, and tagged releases
```

</details>

<details>
<summary><b>Stack and engineering rules</b></summary>

Extensions: [WXT](https://wxt.dev) (Manifest V3). Desktop apps:
[Tauri 2](https://tauri.app), Rust and [whisper.cpp](https://github.com/ggml-org/whisper.cpp).
Both: pnpm workspace · React 19 ·
TypeScript (strict) · Tailwind CSS 4 · Radix primitives · Vitest · Playwright.
Dependency versions are pinned and locked; third-party licenses are listed in
each app's `release/THIRD_PARTY_LICENSES` file.

- One clear purpose per app or extension, with the narrowest permissions it can work
  with, each justified.
- Process user content on the device. No remote code, no hidden network
  requests, no analytics. Desktop apps download only what the user asks for.
- Treat page content and files as untrusted. Pure logic lives in `src/core/`
  with tests for empty, malformed, huge and hostile input.
- Explain real limits in the UI instead of failing silently.

</details>

<details>
<summary><b>Website and releases</b></summary>

`site/` is plain HTML with no build step and no third-party requests. Preview it
with `python -m http.server -d site`.

- `index.html`: the home page, with every product grouped by type.
- `<product>/index.html`: one page per product, for example `tables/`.
- `privacy/<product>.html`: the privacy policies. Store listings link to them, so
  do not change these addresses.
- `assets/site.css`, `site.js`, `theme.js` and `icons.svg`: shared by all pages.
  The privacy pages use `doc.css` and `doc.js`.

To add a product: copy a page of the same type, add its 128 px or larger icon as
`assets/<product>.webp`, and add it to the home page (card, count, hero icon), the
footer of each page, "More from Unmetered Labs" and `privacy/index.html`. A new
type of product, such as a website, gets its own group on the home page.

`.github/workflows/pages.yml` publishes `site/` on every push to `master` that
changes it (enable once under **Settings → Pages → Source: GitHub Actions**).

Pushing a `v*` tag runs `.github/workflows/release.yml`: checks, builds, zips
every extension and attaches the zips plus `SHA256SUMS.txt` to a GitHub
release.

Pushing a `transcribe-v*`, `voice-v*` or `upscaler-v*` tag runs the `release-*.yml` file of
that app in `.github/workflows/`: the Windows checks and build, then a release with the installer,
its checksum and the app's `release/RELEASE_NOTES.md`. The tag must match the version in
the app's `package.json` and `src-tauri/Cargo.toml`. The release is not marked
as the latest one, because the extension pages link to that.

</details>

## License

[MIT](LICENSE) © 2026 Unmetered Labs. Bundled third-party code keeps its own
license; see each app's `release/THIRD_PARTY_LICENSES` file.
