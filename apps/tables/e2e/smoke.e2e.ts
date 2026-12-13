import { expect, test } from "@playwright/test";
import { launchExtension, startServer } from "./harness";

test("popup opens on a fixture page", async () => {
  const server = await startServer();
  const ext = await launchExtension();
  try {
    const page = await ext.context.newPage();
    await page.goto(`${server.origin}/standard.html`);
    const popup = await ext.openPopup(page);
    await expect(popup.getByText("Quarterly prices").first()).toBeVisible();
    await popup.screenshot({ path: "e2e/.results/smoke-popup.png" });
    console.log(await popup.locator("body").innerText());
  } finally {
    await ext.close();
    await server.close();
  }
});
