# Third-party software in the Unmetered Tables package

Licenses read from each installed package's `package.json` on 2026-12-13.
All are permissive; none is copyleft for code. Keep each package's license text
(present in its `node_modules` folder) available with the source distribution.

## Bundled into the extension

| Package                                                                                                                                                       | Version         | License        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | -------------- |
| react, react-dom (incl. scheduler)                                                                                                                            | 19.1.1          | MIT            |
| lucide-react (icons)                                                                                                                                          | 0.468.0         | ISC            |
| @fontsource-variable/inter (Inter typeface, latin subsets used by CSS)                                                                                        | 5.3.2           | OFL-1.1 (font) |
| @radix-ui/react-checkbox, -dialog, -dropdown-menu, -popover, -slot, -switch, -toggle-group, -tooltip and their internal @radix-ui dependencies                | 1.x / 2.x       | MIT            |
| @floating-ui/core, /dom, /react-dom, /utils (via Radix)                                                                                                       | 1.8 / 2.1 / 0.2 | MIT            |
| react-remove-scroll, react-remove-scroll-bar, react-style-singleton, use-callback-ref, use-sidecar, aria-hidden, get-nonce, detect-node-es (via Radix dialog) | see lockfile    | MIT            |
| tslib (via Radix dialog helpers)                                                                                                                              | 2.9.1           | 0BSD           |
| class-variance-authority                                                                                                                                      | 0.7.1           | Apache-2.0     |
| clsx                                                                                                                                                          | 2.1.1           | MIT            |
| tailwind-merge                                                                                                                                                | 3.3.1           | MIT            |
| Tailwind CSS (generated utility CSS only)                                                                                                                     | 4.1.17          | MIT            |

Survey of transitive UI packages: 50 MIT, 1 Apache-2.0
(class-variance-authority), 1 0BSD (tslib).

The Inter font is under the SIL Open Font License 1.1: it may be bundled and
redistributed with software; it may not be sold by itself, and the reserved
font name rules apply only to modified versions of the font.

## Development and test tools (not shipped)

WXT 0.20.6 (MIT), Vite 6 (MIT), TypeScript 5.9.3 (Apache-2.0), Vitest 3.2.4
(MIT), linkedom (ISC), fake-indexeddb 6.2.9 (Apache-2.0), @playwright/test
1.66.0 (Apache-2.0), ESLint (MIT), Prettier (MIT).

## Not included

No code, icons, screenshots or text from other table extensions. The icon is
an original mark (`assets/icon.svg`) and the XLSX and ZIP writers are original
implementations (`src/export/xlsx.ts`, `src/export/zip.ts`).
