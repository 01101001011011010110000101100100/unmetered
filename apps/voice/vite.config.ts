import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { cpSync } from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";

/** Lets pdf.js read Chinese, Japanese and Korean files. Not in `vite dev`. */
const characterMaps: Plugin = {
  name: "character-maps",
  apply: "build",
  writeBundle({ dir = "dist" }) {
    const from = path.join(import.meta.dirname, "node_modules/pdfjs-dist");
    cpSync(path.join(from, "cmaps"), path.join(dir, "cmaps"), {
      recursive: true,
    });
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss(), characterMaps],
  clearScreen: false,
  // Tauri expects this exact address during development.
  server: { port: 1421, strictPort: true },
  worker: { format: "es" },
  // WebView2 is always a current Chromium.
  build: {
    target: "chrome120",
    modulePreload: { polyfill: false },
    chunkSizeWarningLimit: 1500, // pdf.js, loaded only for a PDF
  },
});
