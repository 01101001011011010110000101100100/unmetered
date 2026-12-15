import { defineConfig } from "@playwright/test";

// The specs start the real desktop app and attach to its WebView2 window.
export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.e2e\.ts$/,
  outputDir: "./e2e/.results/runs",
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
});
