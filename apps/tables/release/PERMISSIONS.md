# Permission justifications (Chrome Web Store dashboard)

Verified against the generated production manifest
(`.output/chrome-mv3/manifest.json`, version 1.0.0): `permissions` is exactly
`["activeTab", "scripting", "storage"]`; there are no `host_permissions`,
`optional_permissions`, `content_scripts`, `web_accessible_resources` or
externally connectable entries.

**Single purpose:** Find tables on the web page the user is viewing, let the
user clean them up, and export them locally (CSV, TSV, Excel, JSON, Markdown or
clipboard).

**activeTab:** Grants temporary access to the current tab only after the user
clicks the toolbar button, so the extension can list the tables on that page.
It avoids broad host permissions; no page is accessed without this click.

**scripting:** Injects the extension's own bundled table-reading script into the
active tab (granted by activeTab) to detect tables, show the on-page outline and
selection toolbar, and run a user-started multi-page capture. No remote or
dynamically generated code is executed.

**storage:** Saves the user's export preferences (default format, CSV delimiter,
BOM, header row, formula protection) on the device. Tables the user explicitly
saves are kept in the extension's IndexedDB, also on the device.

**Remote code:** No. All JavaScript, CSS, fonts and icons are bundled in the
package; the extension makes no network requests.

**Data usage disclosures:** The extension handles "website content" (table text
on pages the user opens it on) only locally, to provide its single purpose. It
does not collect or transmit any user data. Certify: not sold to third parties,
not used for unrelated purposes, not used for creditworthiness or lending.
