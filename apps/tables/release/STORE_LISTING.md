# Chrome Web Store listing draft

Verify current field limits in the developer dashboard before submitting.

**Name (manifest):** Unmetered Tables

**Suggested store title:** Unmetered Tables – Export Website Tables
(subject to owner approval of the product name).

**Short description (manifest, 104 characters):**
Find tables on web pages, clean them up and export CSV, Excel, JSON or Markdown. Processed on your device.

**Category:** Productivity (Tools as alternative).

## Detailed description

Unmetered Tables turns tables on web pages into clean data you can use. Click
the toolbar button and it lists every table on the page with its size and a
preview. Pick one and export it, copy it, or save it to your local workspace to
clean it up first.

What you can do
• Detect HTML tables and ARIA grids, including merged cells, hidden rows and
captions; layout tables are listed last instead of being hidden
• Export CSV, TSV, Excel (.xlsx), JSON and Markdown, or copy for pasting into a
spreadsheet; choose filename, delimiter, header row, BOM and columns
• Spreadsheet formula protection is on by default, including for the clipboard
• Capture tables that span several pages: pick the "Next" or "Load more" button
yourself, or scroll a virtualized grid, with pause, cancel, finish, page
limits and duplicate removal
• Edit in the workspace: edit cells, sort, search, filter, hide, rename,
reorder and remove columns, delete rows, remove duplicates, trim spaces,
remove empty rows or columns, find and replace, undo/redo and reset
• Handles large tables (tested to 100,000 rows) with progress, cancellation and
a virtualized grid
• Light, dark and system themes; keyboard accessible

Private by design
• Runs only on the tab where you click the button (activeTab); no host access
• Nothing is uploaded; no account, analytics, ads or tracking
• Tables are stored only when you choose Save, and you can delete them anytime

Limits
• Chrome does not allow extensions on chrome:// pages, the Chrome Web Store and
some other protected pages
• Tables inside cross-origin frames, closed shadow roots, canvas or images
cannot be read
• Multi-page capture needs a button you can pick or a scrollable grid, and works
at the pace of the site

Free and open source. No paid tier and no feature limits.

## Screenshots

`screenshots/` holds real captures from the production build against local fixture pages, in dark and light themes. Regenerate them with `pnpm --filter @unmetered/tables e2e -- visual.e2e.ts` (output in `e2e/.results/shots`).

- **Ready for the store (1280×800):** `workspace-*.png` and `page-outlines-*.png`.
- **Need a 1280×800 composition before upload (800×510):** `popup-*.png`.
- **Layout check only (760×700):** `workspace-narrow-*.png`.

Store screenshots should show a real page. The owner should capture final listing images on a real site in Chrome stable.
