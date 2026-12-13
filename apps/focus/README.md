# Unmetered Focus

A Chrome extension (Manifest V3) that blocks distracting websites on your own
schedule, with a Pomodoro-style focus timer. Unlimited block and allow lists,
schedules, locks, a password and stats are all free, and nothing leaves your
device.

Version 1.0.0 is built and tested automatically. It is awaiting manual Chrome
verification and owner sign-off and has not been published.

## Use

- **Popup** (toolbar button): start, pause, skip or stop a focus session; block
  the site in the current tab; see what is blocked right now and why.
- **Options** (gear in the popup): Lists, Schedules, Focus timer, Friction,
  Stats and Settings.
- **Keyboard:** <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> starts or stops
  focus (change it at `chrome://extensions/shortcuts`).

Entries can be a domain (`example.com` also blocks `m.example.com`), a path
(`example.com/shorts`) or a keyword (`casino`, matched anywhere in the address).
Lists import and export as JSON or plain text (one entry per line, `#`
comments).

## Limits, honestly

- Anyone can disable or remove the extension at `chrome://extensions`. Locks and
  the password only protect the extension's own settings.
- Incognito windows are covered only if you allow the extension there.
- Only whole pages are blocked, not embedded frames; keywords match addresses,
  not page text; Chrome's own pages and the Web Store cannot be blocked.

## How it works

Blocking uses Chrome's `declarativeNetRequest` rules, built from your lists on
the device. When a navigation is blocked, `webNavigation` lets the extension
show its own blocked page in that tab. It has no host permissions, reads no
page content and makes no network requests. See
[`release/PRIVACY.md`](release/PRIVACY.md).

## Develop

From the repository root (Node 24.20.0, pnpm 11.25.0):

```sh
pnpm install --frozen-lockfile
pnpm --filter @unmetered/focus dev      # WXT dev build
pnpm --filter @unmetered/focus build    # .output/chrome-mv3
pnpm --filter @unmetered/focus zip      # .output/unmeteredfocus-1.0.0-chrome.zip
pnpm --filter @unmetered/focus e2e      # needs a build and Playwright Chromium
pnpm --filter @unmetered/focus icons    # re-render public/icon/*.png from assets/icon.svg
```

Unit tests run from the root with `pnpm test`. The E2E suite routes all traffic
through a local logging proxy and fails if anything other than local test
fixtures is requested; it writes light and dark screenshots of every screen to
`e2e/.results/shots`.

Layout: `src/core/` pure, tested logic (patterns, schedules, timer, policy, DNR
compiler, stats, locks, import/export); `src/background/` the stateless service
worker; `src/ui/` popup, options and blocked page; `entrypoints/` WXT entries.
