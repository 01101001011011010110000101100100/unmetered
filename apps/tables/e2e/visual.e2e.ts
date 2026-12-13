import { expect, test, type Page } from "@playwright/test";
import { launchExtension, startServer } from "./harness";

const OUT = "e2e/.results/shots";

async function setTheme(page: Page, theme: "light" | "dark") {
  await page.evaluate(
    (value) => localStorage.setItem("unmetered-theme", value),
    theme,
  );
}

for (const theme of ["dark", "light"] as const) {
  test(`screens in ${theme} theme`, async () => {
    const server = await startServer();
    const ext = await launchExtension({ colorScheme: theme });
    try {
      const page = await ext.context.newPage();
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`${server.origin}/standard.html`);
      let popup = await ext.openPopup(page);
      await setTheme(popup, theme);
      await popup.close();
      popup = await ext.openPopup(page);
      await expect(popup.getByText("Alpha")).toBeVisible();
      await popup.waitForTimeout(400);
      await popup.screenshot({ path: `${OUT}/popup-${theme}.png` });
      await popup.getByRole("button", { name: "Export" }).click();
      await popup.waitForTimeout(250);
      await popup.screenshot({ path: `${OUT}/popup-export-${theme}.png` });
      await popup.keyboard.press("Escape");
      await popup.getByRole("button", { name: "Save" }).click();
      await expect(popup.getByText("Saved to workspace")).toBeVisible();
      await popup.screenshot({ path: `${OUT}/popup-saved-${theme}.png` });
      await page.screenshot({ path: `${OUT}/page-outlines-${theme}.png` });
      await popup.getByRole("radio", { name: "Settings" }).click();
      await popup.waitForTimeout(200);
      await popup.screenshot({ path: `${OUT}/popup-settings-${theme}.png` });
      await popup.close();

      const ws = await ext.workspace();
      await setTheme(ws, theme);
      await ws.reload();
      await expect(ws.getByRole("grid")).toBeVisible();
      await ws.waitForTimeout(400);
      await ws.screenshot({ path: `${OUT}/workspace-${theme}.png` });
      await ws.setViewportSize({ width: 760, height: 700 });
      await ws.waitForTimeout(200);
      await ws.screenshot({ path: `${OUT}/workspace-narrow-${theme}.png` });
    } finally {
      await ext.close();
      await server.close();
    }
  });
}
