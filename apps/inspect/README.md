# Unmetered Inspect

Inspect CSS, colors, typography, assets and contrast on any web page. Every
feature is free and everything runs on your device.

Click the toolbar button (or press <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>C</kbd>)
to open the inspector panel on the current tab. Click the button again to
close it.

## Features

| Area      | What you get                                                                                                                                                                       |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Element   | Hover to see box model and distances; click to inspect. Breadcrumbs, parent/child navigation, matched CSS rules by specificity, `:hover`/`:focus` rules, attributes               |
| Code      | Copy clean CSS, Tailwind v4 classes or React style objects, with px or rem units                                                                                                   |
| Colors    | Whole-page palette grouped by use (text, background, border, shadow, SVG, gradient), hex/rgb/hsl/oklch, locate every usage, gradients, eyedropper                                |
| Export    | Palette as CSS variables, SCSS, Tailwind `@theme`, JSON, Adobe ASE or GIMP GPL; typography as CSS or JSON                                                                          |
| Type      | Font families with weights, web font files, text styles by role with live previews, locate every usage                                                                            |
| Assets    | Images, inline SVGs (sanitized), CSS backgrounds, icons, social images, video posters and font files; search, filter, download one, download all or ZIP                         |
| Contrast  | WCAG AA/AAA check of every text element against its real composited background, grouped issues with locate, suggested passing color, manual checker                             |
| Interface | Light/dark/system theme, resizable panel (drag its edge; 360–800 px) on either side, minimize, keyboard navigation (arrows walk the DOM, Esc stops), panel isolated in a closed shadow root so page CSS cannot break it |

## How it works

- `entrypoints/background.ts` injects `inspector.js` with `scripting.executeScript`
  only after the user clicks the action (`activeTab`). On restricted pages it
  shows `unsupported.html` explaining why.
- `src/page/` runs in the page: overlay, picker (a transparent "glass" layer so
  the page never sees hover or clicks while inspecting), time-sliced page scan,
  rule matching and downloads.
- `src/core/` holds pure, unit-tested logic: color parsing and WCAG math, CSS /
  Tailwind / React generation, palette and typography exporters, ZIP writer,
  specificity, settings validation and message validation.
- `src/ui/` is the React panel, rendered into a closed shadow root with styles
  adopted from a constructed stylesheet (works under strict page CSP).

## Development

```sh
pnpm --filter @unmetered/inspect dev
pnpm --filter @unmetered/inspect build      # .output/chrome-mv3
pnpm --filter @unmetered/inspect zip
pnpm --filter @unmetered/inspect e2e        # needs: pnpm exec playwright install chromium
```

Unit tests live in `tests/` and run from the repository root with `pnpm test`.

## Limits

- Chrome blocks extensions on `chrome://` pages, the Chrome Web Store, other
  extensions and the PDF viewer. `file://` pages need "Allow access to file URLs".
- Rules from cross-origin stylesheets cannot be read; the panel says how many
  were skipped. Computed values are always available.
- Contents of cross-origin iframes are not inspected.
- ZIP fetches assets with CORS; assets a server refuses are listed as skipped.
  "Download all" uses Chrome downloads instead and has no CORS limit.
- Page scans are bounded (25,000 elements, 400 assets, 300 SVGs) to stay fast;
  the Overview notes when the element limit was reached.

See [release/PRIVACY.md](release/PRIVACY.md) and
[release/THIRD_PARTY_LICENSES.md](release/THIRD_PARTY_LICENSES.md).
