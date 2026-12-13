import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "wxt";

type WxtVitePlugins = NonNullable<
  Awaited<
    ReturnType<NonNullable<Parameters<typeof defineConfig>[0]["vite"]>>
  >["plugins"]
>;

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  // Tailwind supports Vite 6 and 7; pnpm resolved its peer types to Vite 7,
  // while WXT supplies Vite 6. Bridge the duplicate package types here.
  vite: () => ({
    plugins: tailwindcss() as unknown as WxtVitePlugins,
    // Chrome supports modulepreload natively; the polyfill is the only fetch()
    // call site in the bundle, so leave it out.
    build: { modulePreload: { polyfill: false } },
  }),
  manifestVersion: 3,
  manifest: {
    name: "Unmetered Tables",
    description:
      "Find tables on web pages, clean them up and export CSV, Excel, JSON or Markdown. Processed on your device.",
    version: "1.0.0",
    // CompressionStream("deflate-raw"), Element.checkVisibility options and
    // other APIs used here are available from Chrome 121.
    minimum_chrome_version: "121",
    // activeTab + scripting: read the current tab only after a click on the
    // toolbar button. storage: export preferences. No host permissions.
    permissions: ["activeTab", "scripting", "storage"],
  },
});
