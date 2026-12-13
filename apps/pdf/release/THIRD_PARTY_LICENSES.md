# Third-party software in the Unmetered PDF package

Licenses read from each installed package's `package.json` and license files on
2026-12-13. Versions are pinned exactly in `apps/pdf/package.json` and the
lockfile. Keep each package's license text available with the source
distribution.

## Bundled into the extension

| Package                                                      | Version   | License       | Notes                            |
| ------------------------------------------------------------ | --------- | ------------- | -------------------------------- |
| pdf-lib                                                      | 1.17.1    | MIT           | Writes PDFs (in a worker)        |
| pako                                                         | 1.0.11    | MIT AND Zlib  | pdf-lib dependency (Flate)       |
| @pdf-lib/standard-fonts                                      | 1.0.0     | MIT           | Metrics of the 14 standard fonts |
| @pdf-lib/upng                                                | 1.0.1     | MIT           | PNG decoding for pdf-lib         |
| tslib                                                        | 1.14.1    | 0BSD          | pdf-lib helper                   |
| pdfjs-dist (legacy build and worker)                         | 6.5.438   | Apache-2.0    | Reads, renders and searches PDFs |
| react, react-dom (incl. scheduler)                           | 19.1.1    | MIT           |                                  |
| lucide-react (icons)                                         | 0.468.0   | ISC           |                                  |
| @unmetered/ui and its Radix primitives, clsx, tailwind-merge | workspace | project / MIT | Shared UI                        |
| Tailwind CSS (generated CSS only)                            | 4.1.17    | MIT           |                                  |
| @fontsource-variable/inter (Inter, latin and latin-ext)      | 5.3.2     | OFL-1.1       | Font files                       |

### Files copied from pdfjs-dist into `pdfjs/`

These are copied unmodified, with their license files alongside:

| Folder                     | Content                         | License                                                                                         |
| -------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------- |
| `pdfjs/cmaps/`             | Adobe character maps (`.bcmap`) | See `LICENSE` in the folder (BSD-3-Clause, Adobe)                                               |
| `pdfjs/standard_fonts/`    | Foxit `.pfb` fonts              | BSD-style (PDFium), `LICENSE_FOXIT`                                                             |
| `pdfjs/standard_fonts/`    | Liberation Sans `.ttf`          | GPL-2.0 with the font exception, `LICENSE_LIBERATION`; distributed unmodified as separate files |
| `pdfjs/wasm/openjpeg.wasm` | JPEG 2000 decoder               | BSD-2-Clause (`LICENSE_OPENJPEG`), pdf.js glue Apache-2.0                                       |
| `pdfjs/wasm/jbig2.wasm`    | JBIG2 decoder                   | BSD-style (PDFium, `LICENSE_JBIG2`), pdf.js glue Apache-2.0                                     |
| `pdfjs/wasm/qcms_bg.wasm`  | Colour management               | MIT (`LICENSE_QCMS`), pdf.js glue Apache-2.0                                                    |
| `pdfjs/iccs/`              | CMYK profile                    | CC0-1.0                                                                                         |

Not shipped: the QuickJS sandbox (`quickjs-eval.*`, used by pdf.js only for
PDF scripting, which this extension never enables) and the `*_nowasm_fallback.js`
decoders.

### Security notes

- The pdf.js **legacy** build is used because the modern build calls
  `Map.prototype.getOrInsertComputed` and `Math.sumPrecise` without polyfills.
  The legacy build includes core-js, whose `Function("return this")` global
  fallback is unreachable in Chrome and blocked by the CSP.
- pdf.js is configured with `isEvalSupported: false`, `enableXfa: false` and
  scripting disabled. Its worker is loaded from the package, never from a CDN.

## Development and test tools (not shipped)

WXT 0.20.6 (MIT), Vite (MIT), TypeScript (Apache-2.0), Vitest (MIT),
@playwright/test (Apache-2.0), ESLint (MIT), Prettier (MIT).

## Not included

No code, icons, screenshots or text from Smallpdf, iLovePDF, Adobe Acrobat,
Sejda, PDF24 or other PDF tools. The icon is an original mark
(`assets/icon.svg`). The ZIP writer, page model, range parser, PNG predictor,
EXIF reader and stamping/compression logic are original code in `src/`.
