# Permission justifications (Chrome Web Store dashboard)

Verified against the generated production manifest
(`.output/chrome-mv3/manifest.json`, version 1.0.0): `permissions` is exactly
`["activeTab", "scripting", "storage", "downloads"]`; there are no
`host_permissions`, `optional_permissions`, `content_scripts`,
`web_accessible_resources` or externally connectable entries.
`minimum_chrome_version` is 121.

**Single purpose:** Inspect the design of the web page the user is viewing
(CSS, colors, typography, assets and contrast) and copy or export what they
find.

**activeTab:** Grants temporary access to the current tab only after the user
clicks the toolbar button or presses the shortcut, so the inspector can open on
that page. No broad host permissions; no page is read without this action.

**scripting:** Injects the extension's own bundled inspector script into the
active tab (granted by activeTab). The same click closes it again. No remote or
dynamically generated code is executed.

**storage:** Saves the user's inspector preferences (theme, panel side, color
format, units, code format, box-model overlay) on the device.

**downloads:** Saves an asset the user chooses (an image, SVG, icon or font
file shown in the Assets tab) into `Downloads/Unmetered Inspect/<site>/`. The
request comes only from a deliberate click; the background worker accepts it
only from the extension's own top-frame script and only for http(s) or
image/font `data:` URLs.

**Remote code:** No. All JavaScript and CSS are bundled. The only network
requests are ones the user starts: downloading an asset or building a ZIP of
assets, which fetches the asset URLs that are already on the page.

**Data usage disclosures:** The extension handles "website content" (styles,
text samples and asset URLs of pages the user opens it on) only locally to
provide its single purpose. It does not collect or transmit any user data.
Certify: not sold to third parties, not used for unrelated purposes, not used
for creditworthiness or lending.
