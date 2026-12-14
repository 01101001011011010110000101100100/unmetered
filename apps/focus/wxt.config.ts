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
    // Chrome supports modulepreload natively; leave the fetch() polyfill out.
    build: { modulePreload: { polyfill: false } },
  }),
  manifestVersion: 3,
  manifest: {
    name: "Unmetered Focus",
    description:
      "Block distracting sites, set schedules and run a focus timer. No limits, no account, no tracking. Everything stays on your device.",
    version: "1.0.1",
    // 30,000 dynamic rules (Chrome 121) and runtime.getContexts (116).
    minimum_chrome_version: "121",
    // storage: settings and local stats. alarms: timer, schedules and
    // unblock expiry survive service-worker suspension and restarts.
    // declarativeNetRequest: block and allow rules (no host access needed).
    // webNavigation: notice a blocked navigation and show our blocked page
    // in its place, and catch single-page-app route changes.
    // notifications: optional phase-end notice. offscreen: optional chime.
    permissions: [
      "storage",
      "alarms",
      "declarativeNetRequest",
      "webNavigation",
      "notifications",
      "offscreen",
    ],
    action: { default_title: "Unmetered Focus" },
    commands: {
      "toggle-focus": {
        suggested_key: { default: "Alt+Shift+F" },
        description: "Start or stop a focus session",
      },
    },
    content_security_policy: {
      extension_pages:
        "default-src 'self'; script-src 'self'; object-src 'none'; img-src 'self' data:; font-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'",
    },
  },
});
