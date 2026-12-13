# Release checklist — Unmetered Tables 1.0.0

Status key: [x] verified by the automated run noted, [ ] owner / manual.
See the final engineering report and `docs/STATUS.md` for exact commands and
output. This checklist is not an assurance of store approval.

## Build and code

- [x] `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm format:check`,
      `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm --filter @unmetered/tables zip`
- [x] Generated manifest reviewed: MV3, `activeTab`, `scripting`, `storage`;
      no host permissions, content scripts, web-accessible resources or CSP changes
- [x] No `eval`, `new Function`, remote scripts or fonts; no network requests
      from the extension (E2E blocks and records every non-local request: none)
- [x] ZIP extracted to an empty folder and loaded as an unpacked extension in
      Chromium; smoke test passed
- [x] Third-party licenses reviewed (`THIRD_PARTY_LICENSES.md`)
- [ ] Repository LICENSE file and copyright holder decided by the owner
- [ ] Independent code/security review sign-off

## Manual Chrome stable QA (owner)

- [ ] Load `.output/chrome-mv3` (or the extracted ZIP) in Chrome stable; note version
- [ ] Wikipedia article with several tables; a sortable table; a page with an
      ARIA grid (for example a data-grid demo)
- [ ] Export each format; open the XLSX in Excel and LibreOffice; open CSV with BOM in Excel
- [ ] Multi-page capture on a real paginated site and on a "load more" site;
      Pause, Cancel and Finish; check row counts against the site
- [ ] Workspace: edit, undo/redo, reset, rename, delete, clear all; restart Chrome
      and confirm saved tables and edits remain
- [ ] chrome:// page, Chrome Web Store page, a PDF and a file:// page show clear messages
- [ ] Keyboard only: popup, menus, dialogs, grid editing; visible focus throughout
- [ ] Light, dark and system theme; popup at 800×560; workspace at 900 px width
- [ ] Screen reader spot check (NVDA or VoiceOver) of popup list and grid

## Listing

- [ ] Owner approves name, title and description (`STORE_LISTING.md`)
- [ ] Privacy policy published at a public URL with the contact filled in (`PRIVACY.md`)
- [ ] Dashboard permission and data answers match `PERMISSIONS.md`
- [ ] Screenshots 1280×800 regenerated from the release build (`screenshots/`)
- [ ] Small promo tile 440×280 (not produced yet)
- [ ] Owner registers/uses the developer account and submits; no automated submission
