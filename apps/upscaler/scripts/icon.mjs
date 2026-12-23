// Draws the app's icons from assets/icon.svg. Run it from the repository root:
// node apps/upscaler/scripts/icon.mjs
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const app = path.resolve(import.meta.dirname, "..");
const svg = readFileSync(path.join(app, "assets/icon.svg"), "utf8");
const browser = await chromium.launch();
const draw = async (size) => {
  const page = await browser.newPage({
    viewport: { width: size, height: size },
  });
  await page.setContent(
    `<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
  );
  return page.screenshot({ omitBackground: true });
};
const large = await draw(512);
writeFileSync(path.join(app, "assets/icon.png"), large);
writeFileSync(path.join(app, "src-tauri/icons/icon.png"), large);

const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = await Promise.all(sizes.map(draw));
await browser.close();
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let position = header.length;
sizes.forEach((size, i) => {
  const at = 6 + 16 * i;
  header[at] = header[at + 1] = size % 256; // 0 means 256
  header.writeUInt16LE(1, at + 4);
  header.writeUInt16LE(32, at + 6);
  header.writeUInt32LE(images[i].length, at + 8);
  header.writeUInt32LE(position, at + 12);
  position += images[i].length;
});
writeFileSync(
  path.join(app, "src-tauri/icons/icon.ico"),
  Buffer.concat([header, ...images]),
);
