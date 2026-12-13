# Third-party software in the Unmetered Inspect package

Licenses read from each installed package's `package.json` on 2026-12-13.
All are permissive. Keep each package's license text (in its `node_modules`
folder) available with the source distribution.

## Bundled into the extension

| Package                                                  | Version       | License |
| -------------------------------------------------------- | ------------- | ------- |
| react, react-dom (incl. scheduler)                       | 19.1.1        | MIT     |
| lucide-react (icons)                                     | 0.468.0       | ISC     |
| @unmetered/ui (workspace: `cn`, theme helpers, base CSS) | —             | project |
| clsx, tailwind-merge (via `cn`)                          | 2.1.1 / 3.3.1 | MIT     |
| Tailwind CSS (generated utility CSS only)                | 4.1.17        | MIT     |

No font files are bundled: the panel uses the system UI font stack. Tree-shaking
keeps unused Radix components of `@unmetered/ui` out of `inspector.js`.

## Development and test tools (not shipped)

WXT 0.20.6 (MIT), Vite (MIT), TypeScript (Apache-2.0), Vitest (MIT),
@playwright/test (Apache-2.0), ESLint (MIT), Prettier (MIT).

## Not included

No code, icons, screenshots or text from CSS Peeper or other inspector
extensions. The icon is an original mark (`assets/icon.svg`). The ZIP writer,
ASE writer, color math and CSS generators are original implementations in
`src/core/`.
