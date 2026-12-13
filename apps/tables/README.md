# Unmetered Tables

Find tables on the page you are viewing, clean them up, and export them as CSV,
TSV, Excel, JSON or Markdown. Free, open source, and processed on your device.

## Using it

1. Open a web page with a table and click the toolbar button. Every table on
   the page is listed, largest data tables first, with its size and a preview;
   the selected table is outlined and scrolled into view on the page.
2. **Export** downloads or copies the selected table. **Save** keeps it in your
   local workspace. **Select on page** lets you hover and click a table instead.
3. **Pages** captures a table that spans several pages: click the site's
   "Next" or "Load more" button once to show the extension which control to
   use (the click is not passed to the page), choose limits, then
   **Start collecting**. For virtualized grids choose **Use scrolling instead**.
   Pause, Cancel or Finish at any time.
4. The **workspace** (open from the popup) lists saved tables. Edit cells
   (double-click, Enter or type), sort, filter and search, hide, rename, move
   or remove columns, select and delete rows, clean up (trim, empty rows and
   columns, duplicates, find and replace), undo/redo, reset to the original,
   and export exactly what you see.

Keyboard: arrows move in the grid, Enter or F2 edits, Escape cancels,
Ctrl+A selects all, Ctrl+C copies the selected cells, Ctrl+F searches,
Ctrl+Z / Ctrl+Y undo and redo.

## Exports

| Format | Notes |
|---|---|
| CSV / TSV | RFC 4180 quoting, `\r\n` line ends; delimiter `,` `;` tab or `|`; optional UTF-8 BOM for Excel |
| Excel (.xlsx) | Written locally; text stays text, plain numbers can be stored as numbers; header row bold and frozen. Limits: 1,048,576 rows, 16,384 columns, 32,767 characters per cell (reported, never silently cut) |
| JSON | Array of objects, or `{ headers, rows }` which keeps duplicate column names |
| Markdown | Pipes, backslashes and line breaks escaped |
| Clipboard | Tab-separated, pastes into spreadsheets |

Scope: the current view (filters, sorting, hidden columns), all rows, or
selected rows; columns can be chosen per export.

**Formula protection** (on by default, including copying): a cell that starts
with `=`, `+`, `-`, `@`, their full-width forms, or a control character, is
prefixed with `'` so spreadsheets show it as text. Plain numbers such as `-12`
are left alone. XLSX never writes formulas.

## Privacy and permissions

`activeTab`, `scripting` and `storage` only; no host permissions and no
network requests. Tables are stored (IndexedDB, this device) only when you
press Save. See [release/PRIVACY.md](release/PRIVACY.md) and
[release/PERMISSIONS.md](release/PERMISSIONS.md).

## Limits

- Chrome blocks extensions on `chrome://` pages, the Chrome Web Store, the PDF
  viewer and some other pages; `file://` pages need "Allow access to file URLs".
- Only the top-level page is read: tables inside iframes, closed shadow roots,
  canvas-drawn grids and images are not detected.
- Hidden rows, columns and text are skipped (`display:none`,
  `visibility:hidden` or `collapse`, the `hidden` attribute); visually hidden
  captions are still used as table names.
- Merged cells: the value is repeated in every grid cell it covers.
- Safety guard: 5,000,000 cells per table (extraction stops with an error, no
  truncation). Browser memory and storage quota are the practical limits; see
  [release/BENCHMARKS.md](release/BENCHMARKS.md).
- Multi-page capture: up to 1,000 pages per run, at least 0.25 s between pages;
  it stops when the control disappears or is disabled, when a page brings no
  new rows, or when a page does not change within the wait time.
- Virtualized grids are captured by scrolling and keyed on `aria-rowindex`
  when the site provides it; otherwise duplicate rows are removed by content.

## Development

```sh
pnpm --filter @unmetered/tables dev        # Chrome with hot reload
pnpm --filter @unmetered/tables build      # .output/chrome-mv3
pnpm --filter @unmetered/tables zip        # .output/unmeteredtables-1.0.0-chrome.zip
pnpm --filter @unmetered/tables e2e        # Playwright with the built extension
pnpm --filter @unmetered/tables icons      # re-render public/icon from assets/icon.svg
```

Source layout: `src/core` (discovery and extraction), `src/content` (on-page
agent, overlay, multi-page collector), `src/messaging` (validated popup and
save protocols), `src/data` (immutable dataset edits, view, history),
`src/export` (CSV/TSV/JSON/Markdown/XLSX and formula guard), `src/storage`
(IndexedDB and settings), `src/background`, `src/ui` (popup, workspace, grid).
