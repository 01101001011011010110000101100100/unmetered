# Unmetered Labs

**Good software. No strings attached.**

Unmetered Labs builds open-source browser utilities that run locally. The goal is to make useful tools available without subscriptions, accounts, tracking, or paid feature gates.

The first project, **Unmetered Tables**, is a Chrome extension that finds tables on the page you are viewing, lets you clean them up, and exports them as CSV, TSV, Excel, JSON or Markdown, all on your device. Version 1.0.0 is feature complete and awaiting manual Chrome verification and owner sign-off; it has not been published. See [apps/tables/README.md](apps/tables/README.md).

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
```

The Chrome build is generated under `apps/tables/.output/chrome-mv3`. Load that directory as an unpacked extension in Chrome's developer mode.

## Privacy and project status

The extensions have no backend, analytics, tracking or remote code. Unmetered Tables reads a page only after you click its toolbar button and stores tables only when you choose to save them; see [apps/tables/release/PRIVACY.md](apps/tables/release/PRIVACY.md). The license and copyright holder are still to be decided by the owner.
