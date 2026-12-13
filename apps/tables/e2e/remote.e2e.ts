/**
 * Opt-in check against a public large-table test page. Not part of CI.
 * Run: UNMETERED_REMOTE=1 pnpm --filter @unmetered/tables e2e -- remote.e2e.ts
 * Only the page's own host is reachable; any request made by the extension
 * itself is still blocked and fails the test.
 */
import { expect, test } from "@playwright/test";
import { launchExtension } from "./harness";

const URL_UNDER_TEST = "https://www.georgemike.com/tablecapture/test/large/";

test.skip(!process.env.UNMETERED_REMOTE, "set UNMETERED_REMOTE=1 to run");
test.setTimeout(300_000);

test("public large-table page: detect and read, no extension requests", async () => {
  const ext = await launchExtension({
    allowHosts: [new URL(URL_UNDER_TEST).hostname],
  });
  try {
    const page = await ext.context.newPage();
    const response = await page.goto(URL_UNDER_TEST, { timeout: 60_000 });
    test.skip(
      !response || !response.ok(),
      `page not reachable (${response?.status() ?? "no response"})`,
    );
    const domRows = await page.locator("table tr").count();
    const popup = await ext.openPopup(page);
    await expect(popup.getByText(/^Read in /)).toBeVisible({
      timeout: 240_000,
    });
    const summary = await popup
      .getByText(/ rows × \d+ columns$/)
      .first()
      .innerText();
    const read = await popup.getByText(/^Read in /).innerText();
    const openToPreview = Math.round(
      await popup.evaluate(() => performance.now()),
    );
    console.log(
      JSON.stringify({
        url: URL_UNDER_TEST,
        domRows,
        summary,
        read,
        openToPreview,
      }),
    );
    expect(ext.externalRequests).toEqual([]);
  } finally {
    await ext.close();
  }
});
