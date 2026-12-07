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
  vite: () => ({ plugins: tailwindcss() as unknown as WxtVitePlugins }),
  manifestVersion: 3,
  manifest: {
    name: "Unmetered Tables",
    description: "A local-first table utility in development.",
    version: "0.0.1",
    permissions: ["activeTab", "scripting", "storage"],
  },
});
