# Release checklist — Unmetered Inspect 1.0.0

Status key: [x] verified by the automated run noted, [ ] owner / manual.
See `docs/STATUS.md` for exact commands and output. This checklist is not an
assurance of store approval.

## Build and code

- [x] `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`,
      `pnpm --filter @unmetered/inspect zip` (2026-12-13)
- [x] `prettier --check --end-of-line auto .` (plain `pnpm format:check` fails on
      this Windows checkout only because of CRLF line endings; CI runs on Linux)
- [x] Playwright E2E (light, dark, minimize + strict-CSP page): 3/3 pass
- [x] Generated manifest reviewed: MV3, `activeTab`, `scripting`, `storage`,
      `downloads`; no host permissions, content scripts or web-accessible resources
- [x] No `eval`, `new Function` or remote scripts in the bundle; the only
      `fetch` is the user-started ZIP export
- [x] Third-party licenses reviewed (`THIRD_PARTY_LICENSES.md`)
- [ ] Repository LICENSE file and copyright holder decided by the owner
- [ ] Independent code/security review sign-off

## Manual Chrome stable QA (owner)

- [ ] Load `.output/chrome-mv3` (or the extracted ZIP) in Chrome stable; note version
- [ ] Toolbar click and Alt+Shift+C open and close the panel
- [ ] Sites to try: a marketing site, a docs site with web fonts, a site with
      strict CSP (e.g. GitHub), a page with iframes, a very long page
- [ ] Hover/inspect, arrow-key navigation, Esc; copy CSS / Tailwind / React
- [ ] Colors: scan, locate, eyedropper, each palette export (open ASE in a design tool)
- [ ] Type: previews, locate, font file download; typography export
- [ ] Assets: download one, download all, ZIP (check skipped count on a CDN site)
- [ ] Contrast: issues match a manual check; suggested color passes
- [ ] chrome:// page, Chrome Web Store, PDF and file:// show the explanation popup
- [ ] Keyboard only; visible focus; light, dark, system; left and right side
- [ ] Screen reader spot check of tabs and buttons

## Listing

- [ ] Owner approves name, title and description (`STORE_LISTING.md`)
- [ ] Privacy policy published at a public URL with contact filled in (`PRIVACY.md`)
- [ ] Dashboard permission and data answers match `PERMISSIONS.md`
- [ ] Screenshots 1280×800 from the release build
- [ ] Small promo tile 440×280
- [ ] Owner submits; no automated submission
