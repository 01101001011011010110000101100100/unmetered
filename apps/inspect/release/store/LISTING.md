# Chrome Web Store listing — Unmetered Inspect

Copy-paste ready. Verify field limits in the developer dashboard before submitting.

| Field                           | Value / file                                                                 |
| ------------------------------- | ---------------------------------------------------------------------------- |
| Store title                     | Unmetered Inspect – CSS, Colors, Fonts & Assets                              |
| Category                        | Developer Tools                                                              |
| Extension icon (128 × 128)      | `icon-128.png` (same file as `public/icon/128.png`: 96 px art, 16 px margin) |
| Screenshots (1280 × 800)        | `screenshot-1.png` … `screenshot-5.png`, in this order                       |
| Small promo tile (440 × 280)    | `promo-small.png`                                                            |
| Marquee promo tile (1400 × 560) | `promo-marquee.png`                                                          |

## Short description (113 / 132 characters)

This is the manifest `description`, which the store shows as the summary. Changing it means a manifest change and a new build.

```
Inspect CSS, colors, typography, assets and contrast on any page. Every feature free, processed on your device.
```

## Detailed description

```
See how any website is built, without paying for it.

Unmetered Inspect opens a panel beside the page. Hover to see sizes, spacing and distances. Click an element to see its styles. Or scan the whole page for its color palette, fonts, assets and contrast problems.

Every feature is free. No account, no subscription, no trial and no daily limit.

INSPECT ANY ELEMENT
• Box model overlay with margin, border and padding, plus size labels
• Hold Alt to measure the distance between two elements
• Typography, colors, backgrounds, borders, shadows, flex and grid
• Matched CSS rules in specificity order, plus :hover, :focus and :active rules
• Copy clean CSS, Tailwind classes or a React style object, in px or rem
• Walk to parent, child and sibling elements with the arrow keys

COLORS
• The page's whole palette, grouped by text, background, border, shadow, SVG and gradient, with usage counts
• HEX, RGB, HSL or OKLCH
• Highlight every element that uses a color, one by one
• Pick any pixel on screen with the eyedropper
• Export as CSS variables, SCSS, a Tailwind theme, JSON, Adobe ASE or a GIMP palette

TYPOGRAPHY
• Font families with weights and loaded web fonts
• Every text style, grouped as heading, body, link, button and caption, with live samples
• Locate each use on the page; export text styles as CSS or JSON

ASSETS
• Images, inline SVGs, icons, CSS backgrounds, video posters, social preview images and web font files
• Filter, search, grid or list view
• Download one, download all, or save a ZIP; copy SVG markup or a URL

CONTRAST
• WCAG 2.2 check of all text against its real background: fail, AA and AAA
• Jump to each failing element on the page
• Manual checker with suggested passing colors

COMFORT
• Light, dark and system themes; panel on either side
• Keyboard navigation; open and close with Alt+Shift+C

PRIVATE BY DESIGN
• Runs only on the tab where you click the button (activeTab); no access to other sites
• Nothing is uploaded: no account, analytics, ads or tracking
• Open source

LIMITS
• Chrome does not allow extensions on chrome:// pages, the Chrome Web Store or the built-in PDF viewer
• Rules in stylesheets from other domains can't be read (computed values still are)
• Closed shadow roots, canvas and WebGL content can't be inspected
• Only the top frame of a page is inspected

Part of Unmetered Labs: good software, no strings attached.
```

## Screenshot captions (for reference; the headline is in each image)

1. Inspect any element, instantly
2. The whole palette, grouped and exportable
3. Fonts and text styles at a glance
4. Download every asset on the page
5. Catch contrast issues before users do

## How the art was made

All UI in the images is a real capture of the production build (`.output/chrome-mv3`, v1.0.1) in Playwright's Chromium at 2× pixel density. `demo/` is a fictional site ("Mossbay", shown on the reserved `mossbay.example` host by request routing; nothing is fetched from the network). `scripts/store/compose.mjs` only adds the backdrop, headline and browser frame.

```
pnpm --filter @unmetered/inspect build
STORE_SHOTS=1 pnpm --filter @unmetered/inspect e2e -- store.e2e.ts   # → raw/ (not tracked)
node scripts/store/compose.mjs                                       # → *.png here
```
