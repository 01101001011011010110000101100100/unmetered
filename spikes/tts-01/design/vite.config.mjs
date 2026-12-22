// Design preview only. Borrows the tools and packages of apps/transcribe, so
// that nothing has to be installed for it.
import { fileURLToPath } from "node:url";

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
const modules = "../../../apps/transcribe/node_modules/";
// Loaded at run time, so that they find their own packages.
const load = async (path) =>
  (await import(new URL(modules + path, import.meta.url).href)).default;
const react = await load("@vitejs/plugin-react/dist/index.js");
const tailwindcss = await load("@tailwindcss/vite/dist/index.mjs");

export default {
  root: at("."),
  cacheDir: at("../../../node_modules/.vite-speak-design"),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: ["react-dom", "react", "lucide-react"].map((name) => ({
      find: new RegExp(`^${name}(?=$|/)`),
      replacement: at(modules + name),
    })),
  },
  server: {
    port: 1430,
    strictPort: true,
    fs: { allow: [at("../../..")] },
  },
};
