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
    build: { modulePreload: { polyfill: false } },
  }),
  manifestVersion: 3,
  manifest: {
    name: "Unmetered Inspect",
    description:
      "Inspect CSS, colors, typography, assets and contrast on any page. Every feature free, processed on your device.",
    version: "1.0.1",
    // Element.checkVisibility options, EyeDropper and CSS nesting APIs.
    minimum_chrome_version: "121",
    // activeTab + scripting: inject the inspector only after a click on the
    // toolbar button or the shortcut. storage: panel settings. downloads:
    // save page images/fonts from their original URL on request.
    permissions: ["activeTab", "scripting", "storage", "downloads"],
    action: { default_title: "Inspect this page (Alt+Shift+C)" },
    commands: {
      _execute_action: {
        suggested_key: { default: "Alt+Shift+C" },
        description: "Open or close the inspector on this page",
      },
    },
  },
});
