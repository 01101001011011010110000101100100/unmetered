# Unmetered Labs landing page

A single static page (`index.html`) with its assets. No build step, no
third-party requests, no cookies or analytics.

- Preview: `python -m http.server -d site` and open http://localhost:8000.
- Deploy: `.github/workflows/pages.yml` publishes this folder to GitHub Pages
  on every push to `master` that touches `site/`. Enable it once in the
  repository's Settings → Pages → Source: **GitHub Actions**.
- On `*.github.io` the GitHub links and the clone command are filled in
  automatically from the page URL.

Assets: extension icons are copied from `apps/*/assets/icon.svg`; the Inter
font (`assets/inter.woff2`, latin subset) is from `@fontsource-variable/inter`
5.3.2 under the SIL Open Font License 1.1.
