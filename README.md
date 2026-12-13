# Unmetered Labs

**Good software. No strings attached.**

Unmetered Labs builds open-source browser utilities that run locally. The goal is to make useful tools available without subscriptions, accounts, tracking, or paid feature gates.

The first project, **Unmetered Tables**, is a Chrome extension that finds tables on the page you are viewing, lets you clean them up, and exports them as CSV, TSV, Excel, JSON or Markdown, all on your device. Version 1.0.0 is feature complete and awaiting manual Chrome verification and owner sign-off; it has not been published. See [apps/tables/README.md](apps/tables/README.md).

**Unmetered Inspect** is a Chrome extension that shows the CSS, colors, typography, assets and contrast of any page, with every feature free: copy CSS/Tailwind/React code, export palettes (CSS, SCSS, Tailwind, JSON, ASE, GPL), download assets or a ZIP, and check WCAG contrast. Version 1.0.0 is awaiting manual Chrome verification and owner sign-off; it has not been published. See [apps/inspect/README.md](apps/inspect/README.md).

**Unmetered PDF** is a complete PDF toolkit that runs on your device: merge, organize, split, compress, convert to and from images, edit and sign, fill forms, watermark, page numbers and metadata, with no uploads, no account and no limits. It needs no Chrome permissions. Version 1.0.0 is built and tested and awaits manual Chrome verification and owner sign-off. See [apps/pdf/README.md](apps/pdf/README.md).

## Development

Use Node.js 24.20.0 and pnpm 11.25.0. From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm build
pnpm --filter @unmetered/tables dev
pnpm --filter @unmetered/tables zip
pnpm --filter @unmetered/tables e2e   # needs: pnpm exec playwright install chromium
pnpm --filter @unmetered/inspect dev
pnpm --filter @unmetered/inspect zip
pnpm --filter @unmetered/inspect e2e
pnpm --filter @unmetered/pdf dev
pnpm --filter @unmetered/pdf zip
pnpm --filter @unmetered/pdf e2e
```

Each Chrome build is generated under `apps/<app>/.output/chrome-mv3`. Load that directory as an unpacked extension in Chrome's developer mode.

## Privacy and project status

The extensions have no backend, analytics, tracking or remote code. Unmetered Tables reads a page only after you click its toolbar button and stores tables only when you choose to save them; see [apps/tables/release/PRIVACY.md](apps/tables/release/PRIVACY.md). Unmetered Inspect also runs only after a click and stores only its preferences; see [apps/inspect/release/PRIVACY.md](apps/inspect/release/PRIVACY.md). Unmetered PDF only opens files you choose and cannot make network requests; see [apps/pdf/release/PRIVACY.md](apps/pdf/release/PRIVACY.md). The license and copyright holder are still to be decided by the owner.
