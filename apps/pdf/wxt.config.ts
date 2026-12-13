import tailwindcss from "@tailwindcss/vite";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "wxt";

type WxtVitePlugins = NonNullable<
  Awaited<
    ReturnType<NonNullable<Parameters<typeof defineConfig>[0]["vite"]>>
  >["plugins"]
>;

const here = path.dirname(fileURLToPath(import.meta.url));
const pdfjsRoot = path.join(here, "node_modules/pdfjs-dist");

// pdf.js loads character maps, the 14 standard fonts and its WebAssembly
// decoders (JPEG 2000, colour profiles) at run time. They are copied from the
// installed package into the extension so nothing is fetched from a CDN.
const PDFJS_DIRS = ["cmaps", "standard_fonts", "wasm", "iccs"];

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  // Tailwind supports Vite 6 and 7; pnpm resolved its peer types to Vite 7,
  // while WXT supplies Vite 6. Bridge the duplicate package types here.
  vite: () => ({
    plugins: tailwindcss() as unknown as WxtVitePlugins,
    // Chrome supports modulepreload natively; leave the fetch() polyfill out.
    build: { modulePreload: { polyfill: false }, chunkSizeWarningLimit: 2000 },
    worker: { format: "es" },
  }),
  hooks: {
    "build:publicAssets": (_wxt, files) => {
      for (const dir of PDFJS_DIRS) {
        let names: string[] = [];
        try {
          names = readdirSync(path.join(pdfjsRoot, dir));
        } catch {
          continue;
        }
        for (const name of names) {
          // QuickJS powers pdf.js's optional PDF JavaScript sandbox, which
          // this extension never enables; it is not shipped.
          if (/quickjs|nowasm_fallback/i.test(name)) continue;
          files.push({
            absoluteSrc: path.join(pdfjsRoot, dir, name),
            relativeDest: `pdfjs/${dir}/${name}`,
          });
        }
      }
    },
  },
  manifestVersion: 3,
  manifest: {
    name: "Unmetered PDF",
    description:
      "Merge, split, organize, compress, convert, sign and edit PDFs. No limits, no uploads, no account. Processed on your device.",
    version: "1.0.0",
    minimum_chrome_version: "121",
    // No permissions: the toolbar button opens an extension page, files come
    // from the user's file picker or drag and drop, and results are saved
    // with ordinary downloads. Preferences live in the page's localStorage.
    permissions: [],
    action: { default_title: "Open Unmetered PDF" },
    // Extension pages may load only the extension's own files. connect-src
    // 'self' means the app cannot send anything to a server even by mistake.
    // wasm-unsafe-eval lets pdf.js run its bundled image decoders (WebAssembly).
    content_security_policy: {
      extension_pages:
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; img-src 'self' blob: data:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:; worker-src 'self'; frame-src 'none'; base-uri 'none'; form-action 'none'",
    },
  },
});
