# Unmetered PDF 1.0.0 — release checklist

Automated items were run on 2026-12-13 (Windows 11, Node 24.20.0,
pnpm 11.25.0). Manual items are **not done** until a person ticks them in
Chrome stable.

## Automated

- [x] `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`
- [x] `pnpm format:check` (CRLF-only failures checked with `prettier --check --end-of-line auto .`)
- [x] `pnpm --filter @unmetered/pdf zip` → `.output/unmeteredpdf-1.0.0-chrome.zip`
- [x] `pnpm --filter @unmetered/pdf e2e` (Playwright Chromium, unpacked build): 13 tests
- [x] Production manifest reviewed: no permissions, strict CSP
- [x] Bundle scanned for `eval`, `new Function`, remote URLs (see PERMISSIONS.md)

## Manual (Chrome stable, unpacked `.output/chrome-mv3`, then the ZIP)

- [ ] Toolbar button opens the app; a second click focuses the same tab
- [ ] Drag a PDF from the desktop onto the home screen and onto each tool
- [ ] Merge 3 real-world PDFs (scanned, text and form) and check the result in Chrome's PDF viewer
- [ ] Organize: drag a page, keyboard reorder (Alt+Arrow), rotate (R), delete (Del), undo/redo (Ctrl+Z/Y)
- [ ] Split a 100+ page document by ranges and every N pages; open the ZIP
- [ ] Images to PDF with a phone photo (EXIF rotation) and a WebP
- [ ] PDF to images at 300 DPI; check pixel size and the "rendered below DPI" note on a huge page
- [ ] Compress a scanned PDF (smaller) and a text-only PDF ("cannot shrink")
- [ ] Edit & sign: draw a signature with mouse/pen, type one, upload a PNG; move/resize; Apply
- [ ] Fill a real AcroForm; flatten; check in another viewer
- [ ] Watermark (centred and tiled), page numbers, metadata, viewer search
- [ ] Password-protected PDF: unlock to view and convert; edit tools explain why they are unavailable
- [ ] Cancel a long job (e.g. compress a 200 MB file) and confirm the UI recovers
- [ ] Settings: theme light/dark/system; recent files opt-in, reopen, clear
- [ ] Keyboard only: every tool reachable, focus visible, dialogs trap and return focus
- [ ] Screen reader spot check (NVDA or VoiceOver) on home, organize grid and signature dialog
- [ ] Narrow window (≈420 px) for each tool
- [ ] DevTools Network panel shows no requests outside `chrome-extension://`

## Owner decisions

- [ ] License and copyright holder
- [ ] Privacy contact and hosted privacy policy URL
- [ ] Store screenshots and promo tile
- [ ] Store account and submission (not done by agents)
