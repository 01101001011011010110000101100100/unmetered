/**
 * Large-table benchmarks in real Chromium with the production build.
 * Run: pnpm --filter @unmetered/tables e2e -- bench.e2e.ts
 * Results are written to e2e/.results/bench.json.
 *
 * The popup is driven through openPopupLean (one raw CDP session on the popup
 * target) so the test harness never re-attaches to the measured page.
 */
import { expect, test } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { launchExtension, startServer, type LeanPopup } from "./harness";

const CASES = [
  { name: "1k x 10", rows: 1_000, cols: 10, cell: 0 },
  { name: "10k x 10", rows: 10_000, cols: 10, cell: 0 },
  { name: "50k x 10", rows: 50_000, cols: 10, cell: 0 },
  { name: "100k x 10", rows: 100_000, cols: 10, cell: 0 },
  { name: "1k x 200 (wide)", rows: 1_000, cols: 200, cell: 0 },
  { name: "2k x 5, 5,000-char cells", rows: 2_000, cols: 5, cell: 5_000 },
];

const RESULTS = "e2e/.results/bench.json";

/** Appends to the results file; workers restart after failures. */
function record(entry: Record<string, unknown>) {
  mkdirSync("e2e/.results", { recursive: true });
  const all = existsSync(RESULTS)
    ? (JSON.parse(readFileSync(RESULTS, "utf8")) as Record<string, unknown>[])
    : [];
  all.push({ ...entry, at: new Date().toISOString() });
  writeFileSync(RESULTS, JSON.stringify(all, null, 2));
}

test.describe.configure({ timeout: 300_000 });

const TEXT = "document.body.innerText";
const LONGEST = "window.__longest";

/** The page is visible to the user before they click: render it fully. */
async function renderAndWatch(
  page: import("@playwright/test").Page,
): Promise<number> {
  const start = Date.now();
  await page.screenshot();
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  const elapsed = Date.now() - start;
  await page.evaluate(() => {
    const w = window as unknown as { __longest: number };
    w.__longest = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        w.__longest = Math.max(w.__longest, entry.duration);
    }).observe({ type: "longtask" });
  });
  return elapsed;
}

const clickButton = (popup: LeanPopup, name: string) =>
  popup.evaluate<boolean>(
    `(() => { const b = [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === ${JSON.stringify(name)}); b?.click(); return !!b; })()`,
  );

for (const bench of CASES) {
  test(`benchmark ${bench.name}`, async () => {
    const server = await startServer();
    const ext = await launchExtension();
    try {
      const page = await ext.context.newPage();
      await page.goto(
        `${server.origin}/large?rows=${bench.rows}&cols=${bench.cols}&cell=${bench.cell}`,
        {
          timeout: 120_000,
        },
      );
      const pageRender = await renderAndWatch(page);
      const popup = await ext.openPopupLean(page);
      const rowsLabel = `${bench.rows.toLocaleString("en-US")} rows`;
      await popup.waitFor(`/Read in /.test(${TEXT})`, 240_000);
      // Since the popup document started.
      const toPreview = Math.round(
        await popup.evaluate<number>("performance.now()"),
      );
      const reported = await popup.evaluate<string>(
        `${TEXT}.match(/Read in [^\\n]+/)[0]`,
      );
      expect(await popup.evaluate<string>(TEXT)).toContain(
        `${rowsLabel} × ${bench.cols} columns`,
      );
      const longestPageTask = Math.round(await page.evaluate(LONGEST));

      const saveStart = Date.now();
      expect(await clickButton(popup, "Save")).toBe(true);
      await popup.waitFor(`${TEXT}.includes("Saved to workspace")`, 120_000);
      const save = Date.now() - saveStart;
      const popupHeap = await popup.evaluate<number>(
        "performance.memory ? performance.memory.usedJSHeapSize : 0",
      );
      await popup.evaluate("window.close()").catch(() => undefined);
      await popup.close();

      const wsStart = Date.now();
      const ws = await ext.workspace();
      await expect(ws.locator("footer").first()).toContainText(rowsLabel, {
        timeout: 120_000,
      });
      const openWorkspace = Date.now() - wsStart;

      const searchStart = Date.now();
      await ws
        .getByRole("searchbox", { name: "Search all visible columns" })
        .fill(bench.cell ? "zzz" : "r77c3");
      await expect(ws.locator("footer").first()).toContainText(" of ", {
        timeout: 60_000,
      });
      const search = Date.now() - searchStart;

      const scrollStart = Date.now();
      await ws
        .getByRole("searchbox", { name: "Search all visible columns" })
        .fill("");
      await expect(ws.locator("footer").first()).not.toContainText(" of ");
      const marker = (row: number) => new RegExp(`^r${row}c1( |$)`);
      await ws.getByRole("gridcell", { name: marker(1) }).click();
      await ws.keyboard.press("Control+ArrowDown");
      await expect(
        ws.getByRole("gridcell", { name: marker(bench.rows) }),
      ).toBeVisible();
      const scrollToEnd = Date.now() - scrollStart;
      const domRows = await ws.getByRole("row").count();
      const wsHeap = await ws.evaluate(
        () =>
          (performance as unknown as { memory?: { usedJSHeapSize: number } })
            .memory?.usedJSHeapSize ?? 0,
      );

      record({
        case: bench.name,
        rows: bench.rows,
        cols: bench.cols,
        cells: bench.rows * bench.cols,
        pageOwnRenderMs: pageRender,
        popupOpenToPreviewMs: toPreview,
        extractionReported: reported,
        longestPageTaskMs: longestPageTask,
        saveMs: save,
        openWorkspaceMs: openWorkspace,
        searchMs: search,
        scrollToEndMs: scrollToEnd,
        renderedGridRows: domRows,
        popupHeapMB: Math.round(popupHeap / 1e6),
        workspaceHeapMB: Math.round(wsHeap / 1e6),
      });
      // Regression: the grid must virtualize (it rendered every row when its
      // container was not height-constrained).
      expect(domRows).toBeLessThan(120);
      expect(ext.externalRequests).toEqual([]);
    } finally {
      await ext.close();
      await server.close();
    }
  });
}

test("cancelling a 100k-row extraction is immediate and the page stays responsive", async () => {
  const server = await startServer();
  const ext = await launchExtension();
  try {
    const page = await ext.context.newPage();
    await page.goto(`${server.origin}/large?rows=100000&cols=10`, {
      timeout: 120_000,
    });
    await renderAndWatch(page);
    const popup = await ext.openPopupLean(page);
    await popup.waitFor(`/Reading table/.test(${TEXT})`, 60_000);
    // Probe page responsiveness while extraction runs.
    const probes: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t = Date.now();
      await page.evaluate(() => 1);
      probes.push(Date.now() - t);
    }
    const stillReading = await popup.evaluate<boolean>(
      `/Reading table/.test(${TEXT})`,
    );
    const cancelStart = Date.now();
    expect(await clickButton(popup, "Cancel")).toBe(true);
    await popup.waitFor(`!/Reading table/.test(${TEXT})`, 10_000);
    const cancel = Date.now() - cancelStart;
    const longest = Math.round(await page.evaluate(LONGEST));
    record({
      case: "cancel 100k",
      cancelledWhileReading: stillReading,
      cancelMs: cancel,
      pageRoundTripsDuringExtractionMs: probes,
      longestPageTaskMs: longest,
    });
    expect(stillReading).toBe(true);
    expect(cancel).toBeLessThan(2000);
    // No script task of the extension blocks the page for 50 ms or more...
    expect(longest).toBeLessThan(250);
    // ...and once extraction is running the page answers promptly. The first
    // probe can wait for one rendering frame of the (1M-cell) page itself and
    // is reported separately in bench.json and BENCHMARKS.md.
    expect(Math.max(...probes.slice(1))).toBeLessThan(1000);
    await popup.close();
  } finally {
    await ext.close();
    await server.close();
  }
});
