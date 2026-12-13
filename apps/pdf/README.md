# Unmetered PDF

A Chrome extension (Manifest V3) with a complete PDF toolkit that runs on your
device: merge, organize, split, compress, convert to and from images, edit and
sign, fill forms, watermark, page numbers, metadata, and a viewer with search.
No uploads, no account, no limits beyond your browser's memory.

Version 1.0.0 is built and tested automatically. It is awaiting manual Chrome
verification and owner sign-off and has not been published.

## Use

Click the toolbar button. The app opens in a tab. Drop PDFs or images on the
home screen, or pick a tool and choose files.

## Develop

From the repository root (Node 24.20.0, pnpm 11.25.0):

```sh
pnpm install --frozen-lockfile
pnpm --filter @unmetered/pdf dev      # WXT dev build
pnpm --filter @unmetered/pdf build    # .output/chrome-mv3
pnpm --filter @unmetered/pdf zip      # .output/unmeteredpdf-1.0.0-chrome.zip
pnpm --filter @unmetered/pdf e2e      # needs a build and Playwright Chromium
pnpm --filter @unmetered/pdf icons    # re-render public/icon/*.png from assets/icon.svg
```

Unit tests run from the root with `pnpm test`.

## Layout

| Path | What |
| --- | --- |
| `entrypoints/background.ts` | Toolbar button → open or focus `app.html` |
| `entrypoints/app/` | The app page |
| `src/core/` | Pure, tested logic: page ranges, names, file sniffing, geometry, page model and history, ZIP, PNG predictors, EXIF, search, limits |
| `src/pdf/` | pdf-lib operations: load, organize, split, images, stamping, forms, metadata, compression, active-content removal |
| `src/worker/` | One module worker per job; cancel terminates it |
| `src/pdfjs/` | pdf.js (legacy build) for rendering, text and passwords |
| `src/storage/` | Preferences (`localStorage`) and opt-in recent files (IndexedDB) |
| `src/ui/` | React UI; one file per tool in `src/ui/tools/` |
| `tests/` | Vitest unit tests with generated fixtures |
| `e2e/` | Playwright tests against the unpacked build, plus screenshots |
| `release/` | Privacy, permissions, store listing, licenses, release checklist |

## Privacy and permissions

No Chrome permissions. The app page's CSP blocks all network requests. See
[release/PRIVACY.md](release/PRIVACY.md) and
[release/PERMISSIONS.md](release/PERMISSIONS.md). The specification is in
`docs/products/pdf.md`.

## Known limits

No password protection or removal (pdf-lib cannot encrypt), no OCR, no XFA
forms, added text limited to the standard PDF fonts (other scripts become
images in Edit), white boxes are not redaction. See the specification for the
full list.
