/**
 * Raw captures of the real production build for the Chrome Web Store listing.
 * Skipped unless STORE_SHOTS=1:
 *   STORE_SHOTS=1 pnpm --filter @unmetered/tables e2e -- store.e2e.ts
 * Output: release/store/raw/*.png (2x), composed by scripts/store/compose.ts.
 */
import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { routeDemo } from "../../../scripts/store/serve";
import { launchExtension } from "./harness";

const here = path.dirname(fileURLToPath(import.meta.url));
const STORE = path.resolve(here, "../release/store");
const RAW = path.join(STORE, "raw");

test.skip(!process.env.STORE_SHOTS, "Set STORE_SHOTS=1 to capture store art");
test.setTimeout(180_000);

async function setTheme(page: Page, theme: "light" | "dark") {
  await page.evaluate(
    (value) => localStorage.setItem("unmetered-theme", value),
    theme,
  );
}

for (const theme of ["dark", "light"] as const) {
  test(`store captures (${theme})`, async () => {
    const ext = await launchExtension({ colorScheme: theme, scale: 2 });
    const shot = (page: Page, name: string) =>
      page.screenshot({ path: path.join(RAW, `${name}-${theme}.png`) });
    try {
      const origin = await routeDemo(
        ext.context,
        "data.riverton.example",
        path.join(STORE, "demo"),
      );
      const page = await ext.context.newPage();
      await page.goto(`${origin}/`);
      await shot(page, "page");
      let popup = await ext.openPopup(page);
      await setTheme(popup, theme);
      await popup.close();
      popup = await ext.openPopup(page);
      await expect(popup.getByText("Harbor Square").first())
        .toBeVisible({
          timeout: 15_000,
        })
        .catch(() => undefined);
      await popup.waitForTimeout(600);
      await shot(popup, "popup");
      await shot(page, "outlines");
      await popup.getByRole("button", { name: "Export" }).click();
      await popup.waitForTimeout(300);
      await shot(popup, "popup-export");
      await popup.keyboard.press("Escape");
      await popup.getByRole("button", { name: "Save" }).click();
      await expect(popup.getByText("Saved to workspace")).toBeVisible();
      await popup.waitForTimeout(300);
      await shot(popup, "popup-saved");
      await popup.close();

      const ws = await ext.workspace();
      await setTheme(ws, theme);
      await ws.reload();
      await expect(ws.getByRole("grid")).toBeVisible();
      await ws.waitForTimeout(500);
      await shot(ws, "workspace");
      await ws.getByRole("button", { name: "Clean up", exact: true }).click();
      await ws.waitForTimeout(300);
      await shot(ws, "workspace-cleanup");
      await ws.keyboard.press("Escape");
      await ws.getByRole("button", { name: "Columns", exact: true }).click();
      await ws.waitForTimeout(300);
      await shot(ws, "workspace-columns");
      await ws.keyboard.press("Escape");
      await ws.getByRole("button", { name: "Export", exact: true }).click();
      await ws.waitForTimeout(300);
      await shot(ws, "workspace-export");
    } finally {
      await ext.close();
    }
  });
}
