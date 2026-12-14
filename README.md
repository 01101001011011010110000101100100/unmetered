<div align="center">

<img src="site/assets/mark.svg" width="88" height="88" alt="Unmetered Labs" />

# Unmetered Labs

### Good software. No strings attached.

Free, open-source browser extensions that do the "Pro" thing, entirely on
your device.<br />
No accounts · no uploads · no daily limits · no tracking.

[![CI](https://github.com/01101001011011010110000101100100/unmetered/actions/workflows/ci.yml/badge.svg)](https://github.com/01101001011011010110000101100100/unmetered/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/01101001011011010110000101100100/unmetered?color=a3e635&labelColor=101217)](https://github.com/01101001011011010110000101100100/unmetered/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-a3e635?labelColor=101217)](LICENSE)
![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-a3e635?labelColor=101217)

[**Website**](https://01101001011011010110000101100100.github.io/unmetered/) ·
[**Download**](https://github.com/01101001011011010110000101100100/unmetered/releases/latest) ·
[**Privacy**](#privacy) ·
[**Build from source**](#build-from-source)

</div>

---

## The extensions

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="apps/tables/public/icon/128.png" width="72" height="72" align="left" alt="" />
      <h3>Unmetered Tables</h3>
      <p>Finds tables on the page you're viewing and lets you clean them up: sort, filter, dedupe, find and replace, undo. Captures tables that span several pages and exports CSV, TSV, Excel, JSON or Markdown.</p>
      <p><sub><b>Permissions</b> <code>activeTab</code> <code>scripting</code> <code>storage</code></sub><br />
      <a href="apps/tables/README.md">Read more →</a></p>
    </td>
    <td width="50%" valign="top">
      <img src="apps/inspect/public/icon/128.png" width="72" height="72" align="left" alt="" />
      <h3>Unmetered Inspect</h3>
      <p>Inspects any page's design: box model, matched CSS, copy as CSS/Tailwind/React, full color palette and typography with exports, asset downloads and ZIP, and a WCAG contrast audit. Opens with <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>C</kbd>.</p>
      <p><sub><b>Permissions</b> <code>activeTab</code> <code>scripting</code> <code>storage</code> <code>downloads</code></sub><br />
      <a href="apps/inspect/README.md">Read more →</a></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="apps/pdf/public/icon/128.png" width="72" height="72" align="left" alt="" />
      <h3>Unmetered PDF</h3>
      <p>A full PDF toolkit in a browser tab: merge, organize, split, compress, images ↔ PDF, edit and sign, fill forms, watermark, page numbers, metadata, and a viewer with search.</p>
      <p><sub><b>Permissions</b> none</sub><br />
      <a href="apps/pdf/README.md">Read more →</a></p>
    </td>
    <td width="50%" valign="top">
      <img src="apps/focus/public/icon/128.png" width="72" height="72" align="left" alt="" />
      <h3>Unmetered Focus</h3>
      <p>Blocks distracting sites by domain, path or keyword with unlimited lists, named schedules, a Pomodoro timer, a calm blocked page, unblock friction, locks and an optional password, plus local stats. Toggle with <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd>.</p>
      <p><sub><b>Permissions</b> <code>declarativeNetRequest</code> <code>webNavigation</code> <code>storage</code> <code>alarms</code> <code>notifications</code> <code>offscreen</code></sub><br />
      <a href="apps/focus/README.md">Read more →</a></p>
    </td>
  </tr>
</table>

> [!NOTE]
> All four are at version **1.0.1**: feature-complete and tested
> automatically, awaiting manual testing in Chrome before Chrome Web Store
> submission. Until then, install them from a release zip or from source.

## Install

**From a release (quickest)**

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
| 🖥️ **On-device** | Your data is processed in the browser. No backend, no account, no analytics, ads or affiliate code. |
| 👆 **Only when asked** | Tables and Inspect read a page **only after you click** their toolbar button (`activeTab`). Neither has blanket access to all websites. |
| 🔒 **No permissions** | PDF requests no permissions at all, and its page blocks every network request. |
| 🚫 **Built-in blocking** | Focus blocks sites with Chrome's own rule engine (`declarativeNetRequest`) and uses `webNavigation` only to show its blocked page. No host access, no page content, no network requests; lists, schedules and stats never leave the device. |
| 📦 **All code bundled** | No CDN scripts, no `eval`, no code downloaded later. |

Privacy policies: [Tables](apps/tables/release/PRIVACY.md) ·
[Inspect](apps/inspect/release/PRIVACY.md) ·
[PDF](apps/pdf/release/PRIVACY.md) · [Focus](apps/focus/release/PRIVACY.md).
The same policies are published as web pages in [`site/privacy/`](site/privacy/)
(`<pages-url>/privacy/tables.html`, `inspect.html`, `pdf.html`, `focus.html`);
use those URLs as the privacy policy link in each Chrome Web Store listing.
Keep the Markdown and HTML versions in step when either changes.

## Build from source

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

Each app's icon artwork lives in `apps/<app>/assets/icon.png` (512 px,
transparent). `python -I scripts/icons.py` regenerates the toolbar and store
sizes in `public/icon/` and the landing-page WebP from it; pass
`<app>=<image>` to import new artwork. It needs Pillow and is a maintainer
tool only, not part of any bundle.

</details>

<details>
<summary><b>Repository layout</b></summary>

```
apps/
  tables/     Unmetered Tables extension
  inspect/    Unmetered Inspect extension
  pdf/        Unmetered PDF extension
  focus/      Unmetered Focus extension
    entrypoints/   Extension entry points (background, popup, pages)
    src/core/      Pure, unit-tested logic
    tests/         Vitest tests (fixtures are generated, never real user data)
    e2e/           Playwright tests that load the production build
    release/       Privacy policy and third-party licenses
packages/
  ui/              Shared React components and theme helpers
  design-tokens/   Shared colors, spacing and type tokens
scripts/           Maintainer tools (icon generation)
site/              Landing page (static, deployed to GitHub Pages)
.github/workflows/ CI, Pages deploy, and tagged releases
```

</details>

<details>
<summary><b>Stack and engineering rules</b></summary>

pnpm workspace · [WXT](https://wxt.dev) (Manifest V3) · React 19 ·
TypeScript (strict) · Tailwind CSS 4 · Radix primitives · Vitest · Playwright.
Dependency versions are pinned and locked; third-party licenses are listed in
each app's `release/THIRD_PARTY_LICENSES.md`.

- One clear purpose per extension, with the narrowest permissions it can work
  with, each justified.
- Process user content on the device. No remote code, no hidden network
  requests, no analytics.
- Treat page content and files as untrusted. Pure logic lives in `src/core/`
  with tests for empty, malformed, huge and hostile input.
- Explain real limits in the UI instead of failing silently.

</details>

<details>
<summary><b>Landing page and releases</b></summary>

`site/index.html` is a single static page with no build step and no
third-party requests. Preview it with `python -m http.server -d site`.
`.github/workflows/pages.yml` publishes `site/` on every push to `master` that
changes it (enable once under **Settings → Pages → Source: GitHub Actions**).

Pushing a `v*` tag runs `.github/workflows/release.yml`: checks, builds, zips
every extension and attaches the zips plus `SHA256SUMS.txt` to a GitHub
release.

</details>

## License

[MIT](LICENSE) © 2026 Unmetered Labs. Bundled third-party code keeps its own
license; see each app's `release/THIRD_PARTY_LICENSES.md`.
