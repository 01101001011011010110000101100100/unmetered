# Third-party software in the Unmetered Focus package

Licenses read from each installed package's `package.json` and license files on
2026-12-13. Versions are pinned exactly in `apps/focus/package.json` and the
lockfile. Keep each package's license text available with the source
distribution.

## Bundled into the extension

| Package                                                      | Version   | License       | Notes      |
| ------------------------------------------------------------ | --------- | ------------- | ---------- |
| react, react-dom (incl. scheduler)                           | 19.1.1    | MIT           |            |
| lucide-react (icons)                                         | 0.468.0   | ISC           |            |
| @unmetered/ui and its Radix primitives, clsx, tailwind-merge | workspace | project / MIT | Shared UI  |
| Tailwind CSS (generated CSS only)                            | 4.1.17    | MIT           |            |
| @fontsource-variable/inter (Inter, latin and latin-ext)      | 5.3.2     | OFL-1.1       | Font files |

Quotes on the blocked page, preset site lists, the icon and the chime are
original to this project.

## Build and test only (not shipped)

WXT 0.20.6 (MIT), Vite (MIT), TypeScript (Apache-2.0), Vitest 3.2.4 (MIT),
Playwright 1.66.0 (Apache-2.0) (also renders the icons from
`assets/icon.svg`), ESLint (MIT), Prettier (MIT).
