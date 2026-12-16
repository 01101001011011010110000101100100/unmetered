# Chrome Web Store listing — Unmetered Tables

Copy-paste ready. Verify field limits in the developer dashboard before submitting.

| Field                           | Value / file                                                                 |
| ------------------------------- | ---------------------------------------------------------------------------- |
| Store title                     | Unmetered Tables – Export Website Tables                                     |
| Category                        | Productivity (Tools as alternative)                                          |
| Extension icon (128 × 128)      | `icon-128.png` (same file as `public/icon/128.png`: 96 px art, 16 px margin) |
| Screenshots (1280 × 800)        | `screenshot-1.png` … `screenshot-5.png`, in this order                       |
| Small promo tile (440 × 280)    | `promo-small.png`                                                            |
| Marquee promo tile (1400 × 560) | `promo-marquee.png`                                                          |

## Short description (104 / 132 characters)

This is the manifest `description`, which the store shows as the summary. Changing it means a manifest change and a new build.

```
Find tables on web pages, clean them up and export CSV, Excel, JSON or Markdown. Processed on your device.
```

## Detailed description

```
Turn any table on a web page into clean data, for free.

Click the toolbar button and Unmetered Tables lists every table on the page, outlined in place, with its size and a live preview. Export it in one click, copy it into your spreadsheet, or save it to your local workspace to clean it up first.

No account, no row limits, no paid tier.

FIND
• Detects HTML tables and ARIA grids, including merged cells, hidden rows and captions
• Tables are outlined on the page and numbered, so you can see which is which
• Layout tables are listed last instead of being hidden, so no real data goes missing

EXPORT
• CSV, TSV, Excel (.xlsx), JSON and Markdown
• Copy for pasting into Google Sheets, Excel or Numbers, or as CSV, JSON or Markdown
• Choose filename, delimiter, header row, BOM and columns
• Spreadsheet formula protection is on by default, including for the clipboard

TABLES THAT SPAN PAGES
• Pick the site's "Next" or "Load more" button yourself, or scroll a virtualized grid
• Pause, cancel or finish anytime, with page limits and duplicate removal

CLEAN UP IN THE WORKSPACE
• Edit cells, sort, search and filter
• Rename, reorder, hide and remove columns; delete rows
• Remove duplicates, trim spaces, drop empty rows or columns, find and replace
• Undo, redo and reset

BUILT FOR BIG TABLES
• Tested to 100,000 rows, with progress, cancellation and a virtualized grid
• Light, dark and system themes; keyboard accessible

PRIVATE BY DESIGN
• Runs only on the tab where you click the button (activeTab); no access to other sites
• Nothing is uploaded: no account, analytics, ads or tracking
• Tables are stored only when you choose Save, and you can delete them anytime
• Open source

LIMITS
• Chrome does not allow extensions on chrome:// pages, the Chrome Web Store and some other protected pages
• Tables inside cross-origin frames, closed shadow roots, canvas or images can't be read
• Multi-page capture needs a button you can pick or a scrollable grid, and runs at the pace of the site

Part of Unmetered Labs: good software, no strings attached.
```

## Screenshot captions (for reference; the headline is in each image)

1. Find every table on the page
2. Export to CSV, Excel, JSON or Markdown
3. Clean it up in a full workspace
4. Tidy messy data in one click
5. Your data never leaves your browser

## How the art was made

All UI in the images is a real capture of the production build (`.output/chrome-mv3`, v1.0.1) in Playwright's Chromium at 2× pixel density. `demo/` is a fictional open-data page (sample numbers, shown on the reserved `data.riverton.example` host by request routing; nothing is fetched from the network). The popup is captured on its own and placed under the toolbar button, where Chrome shows it. `scripts/store/compose.mjs` only adds the backdrop, headline and browser frame.

```
pnpm --filter @unmetered/tables build
STORE_SHOTS=1 pnpm --filter @unmetered/tables e2e -- store.e2e.ts   # → raw/ (not tracked)
node scripts/store/compose.mjs                                      # → *.png here
```
