import { expect, test } from "@playwright/test";
import {
  clickAndClosePopup,
  launchExtension,
  overlay,
  startServer,
  type ExtensionSession,
  type FixtureServer,
} from "./harness";

let server: FixtureServer;
let ext: ExtensionSession;

test.beforeEach(async () => {
  server = await startServer();
  ext = await launchExtension();
});
test.afterEach(async () => {
  expect(ext.externalRequests).toEqual([]);
  await ext.close();
  await server.close();
});

async function startPicking(path: string, table?: RegExp) {
  const page = await ext.context.newPage();
  await page.goto(`${server.origin}${path}`);
  const popup = await ext.openPopup(page);
  if (table) await popup.getByRole("option", { name: table }).click();
  await expect(popup.getByRole("button", { name: "Pages" })).toBeEnabled();
  await clickAndClosePopup(popup.getByRole("button", { name: "Pages" }));
  const ui = await overlay(page);
  await ui.waitForText(/Click the page's Next or Load more button/);
  return { page, ui };
}

async function setFastTiming(ui: Awaited<ReturnType<typeof overlay>>) {
  await ui.setInput("Pause between pages, in seconds", "0.25");
  await ui.setInput("Wait for each page, in seconds", "3");
}

async function savedRowCount(): Promise<string> {
  const ws = await ext.workspace();
  const status = ws.locator("footer").first();
  await expect(status).toContainText("rows");
  const text = await status.innerText();
  await ws.close();
  return text;
}

test("collects every page through a user-picked Next button, then stops at the end", async () => {
  const { page, ui } = await startPicking("/pagination.html");
  // Picking does not activate the control.
  await page.click("#next");
  await expect(page.locator("#label")).toHaveText("Page 1 of 5");
  await ui.waitForText(/Start collecting/);
  await setFastTiming(ui);
  await ui.click("Start collecting");
  const text = await ui.waitForText(/Collection finished/, 40_000);
  expect(text).toMatch(/50 rows/);
  expect(text).toMatch(/5 pages/);
  expect(text).toMatch(/last page/);
  await ui.click("Save to workspace");
  await ui.waitForText(/Saved to your workspace/);
  expect(await savedRowCount()).toContain("50 rows · 2 columns");
  await ui.detach();
});

test("cancelling stops collection and keeps nothing", async () => {
  const { page, ui } = await startPicking("/pagination.html?delay=800");
  await page.click("#next");
  await ui.waitForText(/Start collecting/);
  await setFastTiming(ui);
  await ui.click("Start collecting");
  await ui.waitForText(/Collecting pages/);
  await ui.click("Cancel");
  await expect
    .poll(() => ui.text())
    .not.toMatch(/Collecting pages|Collection finished/);
  const clicks = await page.evaluate(
    () => (window as unknown as { __nextClicks: number }).__nextClicks,
  );
  await page.waitForTimeout(2500);
  // No further clicks after cancelling.
  expect(
    await page.evaluate(
      () => (window as unknown as { __nextClicks: number }).__nextClicks,
    ),
  ).toBe(clicks);
  const ws = await ext.workspace();
  await expect(ws.getByText("No saved tables", { exact: true })).toBeVisible();
  await ui.detach();
});

test("pause and resume, then finish early", async () => {
  const { page, ui } = await startPicking("/pagination.html?pages=8");
  await page.click("#next");
  await ui.waitForText(/Start collecting/);
  await setFastTiming(ui);
  await ui.click("Start collecting");
  await ui.waitForText(/Collecting pages/);
  await ui.click("Pause");
  await ui.waitForText(/Collection paused/);
  const clicks = await page.evaluate(
    () => (window as unknown as { __nextClicks: number }).__nextClicks,
  );
  await page.waitForTimeout(1500);
  expect(
    await page.evaluate(
      () => (window as unknown as { __nextClicks: number }).__nextClicks,
    ),
  ).toBe(clicks);
  await ui.click("Resume");
  await ui.waitForText(/Collecting pages/);
  await ui.click("Finish");
  const text = await ui.waitForText(/Collection finished/);
  expect(text).toMatch(/Finished by you/);
  await ui.detach();
});

test("collects a load-more table without duplicating rows", async () => {
  const { page, ui } = await startPicking("/loadmore.html");
  await page.click("#more");
  await expect(page.locator("#events tbody tr")).toHaveCount(10);
  await ui.waitForText(/Start collecting/);
  await setFastTiming(ui);
  await ui.click("Start collecting");
  const text = await ui.waitForText(/Collection finished/, 40_000);
  expect(text).toMatch(/35 rows/);
  await ui.detach();
});

test("collects a virtualized grid by scrolling", async () => {
  const { ui } = await startPicking("/virtual.html", /Inventory/);
  await ui.click("Use scrolling instead");
  await ui.waitForText(/Start collecting/);
  await setFastTiming(ui);
  await ui.setInput("Maximum pages", "100");
  await ui.click("Start collecting");
  const text = await ui.waitForText(/Collection finished/, 60_000);
  expect(text).toMatch(/200 rows/);
  await ui.detach();
});

test("stops instead of looping when Next keeps showing the same page", async () => {
  const { page, ui } = await startPicking("/pagination.html?stuck=1&delay=100");
  await page.click("#next");
  await ui.waitForText(/Start collecting/);
  await setFastTiming(ui);
  await ui.click("Start collecting");
  const text = await ui.waitForText(/Collection finished/, 40_000);
  expect(text).toMatch(/10 rows/);
  expect(text).toMatch(/same page|No new rows|repeated|did not change/i);
  await ui.detach();
});
