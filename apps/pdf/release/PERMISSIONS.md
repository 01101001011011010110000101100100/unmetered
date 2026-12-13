# Permission justifications (Chrome Web Store dashboard)

Verified against the generated production manifest
(`.output/chrome-mv3/manifest.json`, version 1.0.0) on 2026-12-13:
`permissions` is `[]`; there are no `host_permissions`,
`optional_permissions`, `content_scripts`, `web_accessible_resources` or
`externally_connectable` entries. `minimum_chrome_version` is 121.

**Single purpose:** Edit, organize, convert and compress PDF files on the
user's own device.

**Permissions:** none. The toolbar button opens the extension's own page
(`app.html`). Files come from the user's file picker or drag and drop, results
are saved with an ordinary download link, and preferences are kept in the
page's `localStorage` (recent files, only if the user opts in, in IndexedDB).

**Content security policy:** `script-src 'self' 'wasm-unsafe-eval'` lets
pdf.js run its bundled WebAssembly image decoders (JPEG 2000, JBIG2, colour
profiles). It does not allow `eval` of JavaScript. `connect-src 'self' blob:
data:` means the page cannot contact any server.

**Remote code:** No. All JavaScript, WebAssembly, fonts and character maps
are bundled. pdf.js loads its own files from the extension package.

**Bundle review (2026-12-13):**

- `eval(` and `new Function(`: none.
- `Function("return this")`: one match each in the app chunk and in the
  pdf.js worker. It is core-js's global-object fallback in the pdf.js legacy
  build. It runs only if `globalThis`, `window` and `self` are all missing,
  which never happens in Chrome, and CSP would block it anyway.
- `fetch(`: pdf.js loading its own `pdfjs/` files (character maps, fonts,
  WebAssembly) from the extension. The URLs are set by the app.
- The `http(s)://` strings in the bundle are XML namespaces, licence and
  documentation URLs and example strings in library code. None is requested.

**Data usage disclosures:** The extension handles files the user chooses only
locally to provide its single purpose. It does not collect or transmit any
user data. Certify: not sold to third parties, not used for unrelated purposes,
not used for creditworthiness or lending.
