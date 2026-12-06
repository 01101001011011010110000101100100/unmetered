import { defineConfig } from "wxt";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifestVersion: 3,
  manifest: {
    name: "Unmetered Tables",
    description: "A local-first table utility in development.",
    version: "0.0.1",
  },
});
