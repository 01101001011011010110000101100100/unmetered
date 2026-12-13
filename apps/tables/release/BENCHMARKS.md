# Unmetered Tables — large-table benchmarks

Measured 2026-12-13 with the production build of 1.0.0.

- **Machine:** AMD Ryzen 5 5600G (6 cores / 12 threads), 20 GB RAM, Windows 11 Pro.
- **Browser:** Chrome for Testing 160.0.8195.19 (Playwright 1.66.0), headless.

Reproduce with:

```sh
pnpm --filter @unmetered/tables build
pnpm --filter @unmetered/tables e2e -- bench.e2e.ts   # raw results: e2e/.results/bench.json (cleared by each Playwright run)
```

## Method

- **Test pages:** served from 127.0.0.1 (`/large?rows=&cols=&cell=`). Every cell holds its own `r{row}c{col}` marker, so the test can check that the last row really arrives.
- **Page rendering first:** the page is fully drawn before the popup opens, as it would be for a user. That drawing time is the page's own cost and is reported separately.
- **No harness re-attachment:** the real popup is opened with `Extensions.triggerAction` and driven over one raw CDP session on the popup only. An earlier harness re-attached Playwright to the page, which forced full-page restyles and inflated timings 3–5×; those numbers were discarded.
- **Workspace:** measured through the normal Playwright page API.
- **Single runs:** each figure is one run. Expect ±20–30 % run-to-run variation.

## Results

| Table                                    | Page's own render | Popup open → preview | Extraction + transfer | Longest page task | Save   | Open workspace | Search | Jump to last row | Grid rows in DOM | Popup / workspace heap |
| ---------------------------------------- | ----------------- | -------------------- | --------------------- | ----------------- | ------ | -------------- | ------ | ---------------- | ---------------- | ---------------------- |
| 1k × 10                                  | 0.25 s            | 0.25 s               | 56 ms                 | none ≥ 50 ms      | 33 ms  | 0.25 s         | 0.22 s | 0.30 s           | 33               | 6 / 15 MB              |
| 10k × 10                                 | 0.9 s             | 0.70 s               | 0.43 s                | none ≥ 50 ms      | 0.13 s | 0.30 s         | 0.25 s | 0.29 s           | 33               | 12 / 20 MB             |
| 50k × 10                                 | 7.3 s             | 3.8 s                | 2.6 s                 | 87 ms             | 0.17 s | 0.38 s         | 0.24 s | 0.31 s           | 33               | 34 / 65 MB             |
| 100k × 10                                | 25.7 s            | 10.4 s               | 7.2 s                 | 206 ms            | 0.53 s | 2.3 s          | 0.47 s | 0.56 s           | 33               | 63 / 73 MB             |
| 1k × 200 (wide)                          | 1.3 s             | 2.3 s                | 1.3 s                 | 661 ms            | 0.10 s | 0.33 s         | 0.23 s | 0.28 s           | 33               | 15 / 27 MB             |
| 2k × 5, 5,000-char cells (50 MB of text) | 0.7 s             | 0.9 s                | 0.30 s                | 133 ms            | 0.28 s | 0.35 s         | 0.23 s | 0.31 s           | 33               | 157 / 175 MB           |

**Run-to-run variation at 50k rows.** Nine runs of the 50k × 10 case varied widely:

- Popup open → preview: 3.8–9.6 s.
- Extraction + transfer: 2.6–8.7 s.
- Longest single page task: 81 ms–3.2 s. Four of the nine runs had one page task over 2 s.

The cause of those long tasks was not identified. They appeared both with and without the outline badges' system font, so that is ruled out. Likely candidates are garbage collection or a rendering frame of the very large page. Treat the table above as typical, not worst case.

**Cancel during a 100k-row read (two runs):**

- The popup returned to idle 19 ms and 54 ms after Cancel.
- No page script task reached 50 ms in either run.
- The page answered later probes in 12–19 ms. The first probe, taken as reading started, waited 1.8 s and 2.2 s, on a rendering frame of the 1-million-cell page rather than on extension script.

## Before / after (fixes made during this benchmarking)

| Issue                                                                      | Before                                                            | After                                                                     |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Workspace grid not virtualizing (its container was not height-constrained) | 1k rows: 1,001 rows in the DOM, 1.7 s to the last row, 47 MB heap | 33 rows in the DOM at every size, about 0.3 s to the last row, 15 MB heap |
| Benchmark harness re-attached to the page under test                       | 10k rows: 3.5 s from popup open to preview                        | 0.70 s (measurement fix, not a product change)                            |

## Limits observed

- **No row cap.** There is a safety guard of 5,000,000 cells per table that stops with a message, never by silent truncation. In practice browser memory is the limit: about 1 KB of heap per 10 short cells in the popup, plus the page's own memory.
- **Large pages are slow to draw.** A page with a 100k-row table takes Chrome itself about 26 s to draw here. Reading such a table takes about 7 s on top of that and the page stays usable meanwhile; the popup shows progress and Cancel.
- **Wide tables have the longest pauses.** Reading costs about 4–7 µs per cell at every size measured, but the 200-column case has the longest single page task (0.66 s), because each row is processed in one step.
- **Saved data lives in IndexedDB.** It counts against the browser's storage quota for the extension, shown in Settings and in the workspace sidebar.

## Not measured

- **Real Chrome stable, headed, with a visible window:** NOT RUN (owner manual QA).

## Public test page

`https://www.georgemike.com/tablecapture/test/large/` was reachable on 2026-12-13:

- The page has 1,000 `tr` elements.
- The popup listed it as 1,000 rows × 6 columns.
- It read the table in 38 ms and showed the preview 221 ms after opening.
- The extension made no network requests. The page's own third-party requests (CDNs, fonts, analytics) were blocked by the test and are not attributed to the extension.

Re-run with `UNMETERED_REMOTE=1 pnpm --filter @unmetered/tables e2e -- remote.e2e.ts`. It is not part of CI.
