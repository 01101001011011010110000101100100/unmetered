import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  // Tauri expects this exact address during development.
  server: { port: 1420, strictPort: true },
  // WebView2 is always a current Chromium.
  build: {
    target: "chrome120",
    modulePreload: { polyfill: false },
    rollupOptions: { input: ["index.html", "overlay.html"] },
  },
});
