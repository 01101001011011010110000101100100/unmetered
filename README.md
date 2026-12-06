# Unmetered Labs

**Good software. No strings attached.**

Unmetered Labs builds open-source browser utilities that run locally. The goal is to make useful tools available without subscriptions, accounts, tracking, or paid feature gates.

The first project, **Unmetered Tables**, is planned as a Chrome extension for extracting and exporting website tables on your device. It is in early development: the current extension is a minimal foundation and does not yet scan or export tables.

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
```

The Chrome build is generated under `apps/tables/.output/chrome-mv3`. Load that directory as an unpacked extension in Chrome's developer mode.

## Privacy and project status

The current foundation has no backend, analytics, or page access. Future functionality is intended to process selected content locally. This project is not yet ready for release. Licensing and the project name are still being finalized.
