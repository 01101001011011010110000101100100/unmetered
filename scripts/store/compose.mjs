/**
 * Composes Chrome Web Store art from real captures of the production build.
 *
 *   STORE_SHOTS=1 pnpm --filter @unmetered/inspect e2e -- store.e2e.ts
 *   STORE_SHOTS=1 pnpm --filter @unmetered/tables e2e -- store.e2e.ts
 *   node scripts/store/compose.mjs            # writes apps/<app>/release/store/*.png
 *
 * Inputs: apps/<app>/release/store/raw/*.png (2x captures of 1280 x 800 CSS px
 * pages, 800 x 560 popups) and apps/<app>/public/icon/128.png.
 * Outputs (exact store sizes): screenshot-1..5.png (1280 x 800),
 * promo-small.png (440 x 280), promo-marquee.png (1400 x 560), icon-128.png.
 *
 * Every UI pixel shown comes from a capture; this script only adds the
 * backdrop, headline and a browser frame. Maintainer tool; not bundled.
 */
import { chromium } from "@playwright/test";
import { copyFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const LIME = "#a3e635";

const img = (file) =>
  `data:image/png;base64,${readFileSync(file).toString("base64")}`;

const PRODUCTS = {
  inspect: {
    name: "Unmetered Inspect",
    host: "mossbay.example",
    promo: {
      line: "CSS, colors, fonts & assets",
      sub: "Every feature free.",
      // Palette swatches from the Colors tab (CSS px of a 1280 px capture).
      peek: { raw: "colors-dark", width: 1280, x: 798, y: 196, scale: 0.62 },
      marquee: {
        title: `Inspect any website.<br><em>Every feature free.</em>`,
        sub: "CSS, colors, typography, assets and contrast. No account, no limits, nothing uploaded.",
        // Start the window view further right so the whole panel shows.
        crop: { x: 300, y: 0 },
      },
    },
    shots: [
      {
        raw: "element-dark",
        title: `Inspect any element, <em>instantly</em>`,
        sub: "Hover for size, spacing and distances. Click for styles, box model and copy-ready CSS, Tailwind or React.",
      },
      {
        raw: "colors-dark",
        title: `The whole palette, <em>grouped and exportable</em>`,
        sub: "HEX, RGB, HSL or OKLCH. Export as CSS variables, SCSS, Tailwind, JSON, Adobe ASE or GIMP.",
      },
      {
        raw: "type-light",
        title: `Fonts and text styles <em>at a glance</em>`,
        sub: "Every family, weight and text style with live samples. Locate each use on the page.",
      },
      {
        raw: "assets-dark",
        title: `Download <em>every asset</em> on the page`,
        sub: "Images, SVGs, icons, backgrounds and web fonts. One at a time, all at once, or as a ZIP.",
      },
      {
        raw: "contrast-dark",
        title: `Catch contrast issues <em>before users do</em>`,
        sub: "WCAG 2.2 checks for all text against its real background, plus a manual checker with passing suggestions.",
      },
    ],
  },
  tables: {
    name: "Unmetered Tables",
    host: "data.riverton.example",
    promo: {
      line: "Export any web table",
      sub: "CSV, Excel, JSON. Free.",
      // The popup's export menu (CSS px of an 800 px popup capture).
      peek: {
        raw: "popup-export-dark",
        width: 800,
        x: 596,
        y: 44,
        scale: 0.78,
      },
      marquee: {
        title: `Any web table to<br><em>CSV, Excel & JSON</em>`,
        sub: "Find, clean up and export tables from any page. No account, no limits, nothing uploaded.",
      },
    },
    shots: [
      {
        raw: "outlines-dark",
        popup: "popup-dark",
        title: `Find <em>every table</em> on the page`,
        sub: "One click outlines each table on the page and previews it instantly, with row and column counts.",
      },
      {
        raw: "page-dark",
        popup: "popup-export-dark",
        title: `Export to <em>CSV, Excel, JSON</em> or Markdown`,
        sub: "Or copy straight into your spreadsheet. Spreadsheet formula protection is on by default.",
      },
      {
        raw: "workspace-dark",
        ext: true,
        title: `Clean it up in a <em>full workspace</em>`,
        sub: "Edit cells, sort, search and filter. Rename, reorder and hide columns, with undo and redo.",
      },
      {
        raw: "workspace-cleanup-light",
        ext: true,
        title: `Tidy messy data <em>in one click</em>`,
        sub: "Trim whitespace, drop empty rows and columns, remove duplicates, find and replace.",
      },
      {
        raw: "page-light",
        popup: "popup-saved-light",
        title: `Your data <em>never leaves</em> your browser`,
        sub: "No account, no uploads, no tracking. Saved tables stay on this device until you delete them.",
      },
    ],
  },
};

const BASE_CSS = `
  * { box-sizing: border-box; margin: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; }
  body {
    font-family: "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif;
    color: #f4f4f5; background: #0b0d11; position: relative;
    -webkit-font-smoothing: antialiased;
  }
  .bg { position: absolute; inset: 0; overflow: hidden; }
  .bg::before { content: ""; position: absolute; inset: 0;
    background:
      radial-gradient(900px 520px at 8% -10%, rgba(163,230,53,.22), transparent 60%),
      radial-gradient(700px 500px at 105% 110%, rgba(56,189,248,.10), transparent 60%),
      linear-gradient(180deg, #0e1116, #0a0c10); }
  .bg::after { content: ""; position: absolute; inset: 0;
    background-image: radial-gradient(rgba(255,255,255,.07) 1px, transparent 1px);
    background-size: 22px 22px;
    -webkit-mask-image: radial-gradient(ellipse at 30% 0%, #000 10%, transparent 70%); }
  em { font-style: normal; color: ${LIME}; }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 600; color: #e4e4e7; }
  .brand img { display: block; }
  .chip { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px;
    border-radius: 999px; border: 1px solid rgba(163,230,53,.35);
    background: rgba(163,230,53,.08); color: #d9f99d; font-size: 13px; font-weight: 600; }
  .window { position: absolute; border-radius: 14px; overflow: hidden; background: #1f2024;
    box-shadow: 0 0 0 1px rgba(255,255,255,.08), 0 40px 80px -20px rgba(0,0,0,.7), 0 0 120px -30px rgba(163,230,53,.25); }
  .bar { height: 42px; display: flex; align-items: center; gap: 14px; padding: 0 16px;
    background: #2a2b30; border-bottom: 1px solid #000; }
  .dots { display: flex; gap: 7px; }
  .dots i { width: 11px; height: 11px; border-radius: 50%; background: #4a4c53; display: block; }
  .url { flex: 1; height: 28px; border-radius: 14px; background: #1c1d21; color: #c4c7cc;
    font-size: 13px; display: flex; align-items: center; gap: 8px; padding: 0 14px; }
  .url svg { opacity: .7; }
  .url img { width: 16px; height: 16px; }
  .tool { width: 30px; height: 30px; border-radius: 8px; display: grid; place-items: center; }
  .tool.on { background: rgba(163,230,53,.18); box-shadow: inset 0 0 0 1.5px rgba(163,230,53,.7); }
  .tool img { width: 20px; height: 20px; }
  .view { position: relative; overflow: hidden; }
  .view > img { position: absolute; display: block; }
  .popup { position: absolute; border-radius: 10px; overflow: hidden;
    box-shadow: 0 0 0 1px rgba(255,255,255,.12), 0 30px 60px -10px rgba(0,0,0,.75); }
  .popup img { display: block; width: 100%; }
`;

const LOCK = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`;

/** A browser window showing a 1280 x 800 capture at `scale`, cropped by `crop`. */
function windowHtml({
  left,
  top,
  width,
  height,
  shot,
  url,
  urlIcon,
  icon,
  toolOn,
  scale,
  crop = { x: 0, y: 0 },
  popup,
}) {
  const viewH = height - 42;
  const popupHtml = popup
    ? `<div class="popup" style="right:${popup.right}px; top:${popup.top}px; width:${800 * popup.scale}px">
         <img src="${popup.src}"></div>`
    : "";
  return `
  <div class="window" style="left:${left}px; top:${top}px; width:${width}px; height:${height}px">
    <div class="bar">
      <div class="dots"><i></i><i></i><i></i></div>
      <div class="url">${urlIcon ? `<img src="${icon}">` : LOCK}<span>${url}</span></div>
      <div class="tool ${toolOn ? "on" : ""}"><img src="${icon}"></div>
    </div>
    <div class="view" style="height:${viewH}px">
      <img src="${shot}" style="width:${1280 * scale}px; left:${-crop.x * scale}px; top:${-crop.y * scale}px">
    </div>
    ${popupHtml}
  </div>`;
}

function screenshotHtml(product, spec, dir, icon) {
  const shot = img(path.join(dir, "raw", `${spec.raw}.png`));
  const W = 1280;
  const winLeft = 64;
  const winTop = 208;
  const winW = W - winLeft * 2;
  const scale = winW / 1280;
  const popup = spec.popup
    ? {
        src: img(path.join(dir, "raw", `${spec.popup}.png`)),
        scale: 0.84,
        right: 12,
        top: 46,
      }
    : null;
  return `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}
    .head { position: absolute; left: 72px; right: 72px; top: 52px; display: flex; justify-content: space-between; align-items: flex-start; gap: 40px; }
    h1 { font-size: 44px; line-height: 1.08; font-weight: 700; letter-spacing: -1.2px; max-width: 760px; }
    p.sub { margin-top: 14px; font-size: 18px; line-height: 1.45; color: #a1a1aa; max-width: 760px; }
    .side { display: flex; flex-direction: column; align-items: flex-end; gap: 12px; padding-top: 6px; }
    .brand { font-size: 17px; }
  </style></head><body><div class="bg"></div>
    <div class="head">
      <div><h1>${spec.title}</h1><p class="sub">${spec.sub}</p></div>
      <div class="side">
        <div class="brand"><img src="${icon}" width="34" height="34">${product.name}</div>
        <span class="chip">Free · No account · On-device</span>
      </div>
    </div>
    ${windowHtml({
      left: winLeft,
      top: winTop,
      width: winW,
      height: 800 - winTop + 40,
      shot,
      scale,
      icon,
      popup,
      toolOn: !!spec.popup || !spec.ext,
      url: spec.ext ? product.name : product.host,
      urlIcon: !!spec.ext,
    })}
  </body></html>`;
}

function smallPromoHtml(product, dir, icon) {
  const p = product.promo;
  const k = p.peek;
  return `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}
    .bg::before { background:
      radial-gradient(360px 260px at 0% 0%, rgba(163,230,53,.28), transparent 65%),
      linear-gradient(180deg, #0e1116, #0a0c10); }
    .txt { position: absolute; left: 28px; top: 30px; width: 228px; }
    .txt img { width: 64px; height: 64px; display: block; margin-left: -6px; }
    .name { margin-top: 14px; font-size: 13px; font-weight: 600; color: #a1a1aa; letter-spacing: .2px; }
    .line { margin-top: 4px; font-size: 26px; line-height: 1.08; font-weight: 700; letter-spacing: -.6px; }
    .s { margin-top: 10px; font-size: 14px; color: #d9f99d; font-weight: 600; }
    .peek { position: absolute; left: 270px; top: 34px; width: 210px; height: 280px; overflow: hidden;
      border-radius: 12px 0 0 0; background: #101217;
      box-shadow: 0 0 0 1px rgba(255,255,255,.12), 0 20px 40px rgba(0,0,0,.6); }
    .peek img { position: absolute; max-width: none; }
  </style></head><body><div class="bg"></div>
    <div class="peek"><img src="${img(path.join(dir, "raw", `${k.raw}.png`))}"
      style="width:${k.width * k.scale}px; left:${-k.x * k.scale}px; top:${-k.y * k.scale}px"></div>
    <div class="txt">
      <img src="${icon}">
      <div class="name">${product.name}</div>
      <div class="line">${p.line}</div>
      <div class="s">${p.sub}</div>
    </div>
  </body></html>`;
}

function marqueeHtml(product, dir, icon) {
  const p = product.promo;
  const s = product.shots[0];
  const shot = img(path.join(dir, "raw", `${s.raw}.png`));
  const popup = s.popup ? img(path.join(dir, "raw", `${s.popup}.png`)) : null;
  return `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}
    .txt { position: absolute; left: 80px; top: 92px; width: 520px; }
    .brand { font-size: 20px; }
    h1 { margin-top: 28px; font-size: 50px; line-height: 1.04; font-weight: 700; letter-spacing: -1.5px; }
    p.sub { margin-top: 16px; font-size: 19px; line-height: 1.45; color: #a1a1aa; }
    .chips { margin-top: 26px; display: flex; gap: 8px; flex-wrap: wrap; }
  </style></head><body><div class="bg"></div>
    ${windowHtml({
      left: 660,
      top: 64,
      width: 900,
      height: 600,
      shot,
      icon,
      toolOn: true,
      scale: 900 / 1280,
      url: product.host,
      crop: p.marquee.crop,
      popup: popup ? { src: popup, scale: 0.72, right: 260, top: 46 } : null,
    })}
    <div class="txt">
      <div class="brand"><img src="${icon}" width="44" height="44">${product.name}</div>
      <h1>${p.marquee.title}</h1>
      <p class="sub">${p.marquee.sub}</p>
      <div class="chips"><span class="chip">Free forever</span><span class="chip">No account</span><span class="chip">Processed on your device</span></div>
    </div>
  </body></html>`;
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const render = async (html, w, h, out) => {
    await page.setViewportSize({ width: w, height: h });
    await page.setContent(html, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: out });
    console.log(`${path.relative(ROOT, out)}  ${w}x${h}`);
  };
  for (const [app, product] of Object.entries(PRODUCTS)) {
    const dir = path.join(ROOT, "apps", app, "release", "store");
    const iconFile = path.join(ROOT, "apps", app, "public", "icon", "128.png");
    const icon = img(path.join(ROOT, "apps", app, "assets", "icon.png"));
    copyFileSync(iconFile, path.join(dir, "icon-128.png"));
    for (const [i, spec] of product.shots.entries())
      await render(
        screenshotHtml(product, spec, dir, icon),
        1280,
        800,
        path.join(dir, `screenshot-${i + 1}.png`),
      );
    await render(
      smallPromoHtml(product, dir, icon),
      440,
      280,
      path.join(dir, "promo-small.png"),
    );
    await render(
      marqueeHtml(product, dir, icon),
      1400,
      560,
      path.join(dir, "promo-marquee.png"),
    );
  }
} finally {
  await browser.close();
}
