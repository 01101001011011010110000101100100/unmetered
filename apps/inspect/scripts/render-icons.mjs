// Renders assets/icon.svg to the PNG sizes Chrome uses (public/icon/*.png).
// Run after changing the icon: pnpm --filter @unmetered/inspect icons
import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const svg = readFileSync(path.join(root, "assets/icon.svg"), "utf8");
const out = path.join(root, "public/icon");
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const size of [16, 32, 48, 128]) {
  // The crosshair detail is dropped at 16 px, where it would only blur.
  const markup = svg
    .replace(/width="128" height="128"/, `width="${size}" height="${size}"`)
    .replace(size <= 16 ? /<g class="detail"[\s\S]*?<\/g>/ : /$^/, "");
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<html><body style="margin:0;background:transparent">${markup}</body></html>`,
  );
  await page
    .locator("svg")
    .screenshot({ path: path.join(out, `${size}.png`), omitBackground: true });
  console.log(`icon/${size}.png`);
}
await browser.close();
