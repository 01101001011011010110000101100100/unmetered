# Unmetered Labs

**Good software. No strings attached.**

Unmetered Labs builds free, open-source browser extensions that do the things
usually locked behind a "Pro" plan, entirely on your device. No accounts, no
uploads, no daily limits, no tracking. Donations may come later; features will
never depend on them.

Landing page: [`site/`](site/index.html), published with GitHub Pages.

## The extensions

| | Extension | What it does | Chrome permissions |
| --- | --- | --- | --- |
| <img src="site/assets/tables.svg" width="32" alt="" /> | [**Unmetered Tables**](apps/tables/README.md) | Finds tables on the page you're viewing, lets you clean them up (sort, filter, dedupe, find and replace, undo), captures tables that span several pages, and exports CSV, TSV, Excel, JSON or Markdown. | `activeTab`, `scripting`, `storage` |
| <img src="site/assets/inspect.svg" width="32" alt="" /> | [**Unmetered Inspect**](apps/inspect/README.md) | Inspects any page's design: box model, matched CSS, copy as CSS/Tailwind/React, full color palette and typography with exports, asset downloads and ZIP, and a WCAG contrast audit. Opens with <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>C</kbd>. | `activeTab`, `scripting`, `storage`, `downloads` |
| <img src="site/assets/pdf.svg" width="32" alt="" /> | [**Unmetered PDF**](apps/pdf/README.md) | A full PDF toolkit in a browser tab: merge, organize, split, compress, images ↔ PDF, edit and sign, fill forms, watermark, page numbers, metadata, and a viewer with search. | none |
| <img src="site/assets/focus.svg" width="32" alt="" /> | [**Unmetered Focus**](apps/focus/README.md) | Blocks distracting sites (domains, paths, keywords) with unlimited block and allow lists, named schedules, a Pomodoro focus timer, a calm blocked page, unblock friction, locks and an optional password, plus local stats. Start or stop focus with <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd>. | `declarativeNetRequest`, `webNavigation`, `storage`, `alarms`, `notifications`, `offscreen` |

All four are at version **1.0.0**. They are feature-complete and tested
automatically, and are awaiting manual testing in Chrome before they go to the
Chrome Web Store. None is published yet.

## Privacy

- Your data is processed in the browser. There is no backend, no account and no
  analytics, ads or affiliate code.
- Tables and Inspect read a page **only after you click** their toolbar button
  (`activeTab`). Neither has blanket access to all websites.
- PDF has no permissions at all, and its page blocks every network request.
- Focus blocks sites with Chrome's built-in rule engine (`declarativeNetRequest`)
  and uses `webNavigation` only to show its blocked page; it has no host access,
  reads no page content and makes no network requests. Its lists, schedules and
  stats never leave the device.
- All code is bundled with the extension: no CDN scripts, `eval` or code
  downloaded later.

Each extension's privacy policy: [Tables](apps/tables/release/PRIVACY.md) ·
[Inspect](apps/inspect/release/PRIVACY.md) · [PDF](apps/pdf/release/PRIVACY.md) · [Focus](apps/focus/release/PRIVACY.md).
The same policies are published as web pages in [`site/privacy/`](site/privacy/)
(`<pages-url>/privacy/tables.html`, `inspect.html`, `pdf.html`, `focus.html`); use those URLs
as the privacy policy link in each Chrome Web Store listing. Keep the Markdown
and HTML versions in step when either changes.

## Try them from source

You need [Node.js 24.20.0](https://nodejs.org/) and
[pnpm 11.25.0](https://pnpm.io/installation) (`corepack enable` sets up the
right pnpm from `package.json`).

```sh
git clone <this repository> unmetered
cd unmetered
pnpm install --frozen-lockfile
pnpm build
```

Then load an extension in Chrome:

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose one of:
   - `apps/tables/.output/chrome-mv3`
   - `apps/inspect/.output/chrome-mv3`
   - `apps/pdf/.output/chrome-mv3`
   - `apps/focus/.output/chrome-mv3`
3. Pin it from the puzzle-piece menu and click its toolbar button.

Chrome 121 or newer is required.

## Development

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

### Stack

pnpm workspace · [WXT](https://wxt.dev) (Manifest V3) · React 19 ·
TypeScript (strict) · Tailwind CSS 4 · Radix primitives · Vitest · Playwright.
Dependency versions are pinned and locked; third-party licenses are listed in
each app's `release/THIRD_PARTY_LICENSES.md`.

### Layout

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
site/              Landing page (static, deployed to GitHub Pages)
.github/workflows/ CI (checks, builds, E2E) and Pages deploy
```

### Engineering rules

- One clear purpose per extension, with the narrowest permissions it can work
  with, each justified.
- Process user content on the device. No remote code, no hidden network
  requests, no analytics.
- Treat page content and files as untrusted. Pure logic lives in `src/core/`
  with tests for empty, malformed, huge and hostile input.
- Explain real limits in the UI instead of failing silently.

## Landing page

`site/index.html` is a single static page with no build step and no
third-party requests. Preview it with `python -m http.server -d site`.
`.github/workflows/pages.yml` publishes `site/` on every push to `master` that
changes it. Enable it once under **Settings → Pages → Source: GitHub
Actions**.

## License

[MIT](LICENSE) © 2026 Unmetered Labs. Bundled third-party code keeps its own
license; see each app's `release/THIRD_PARTY_LICENSES.md`.
