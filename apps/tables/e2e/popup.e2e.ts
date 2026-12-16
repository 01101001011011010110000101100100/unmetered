import { expect, test, type Page } from "@playwright/test";
import { inflateRawSync } from "node:zlib";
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
  expect(
    ext.externalRequests,
    "no network requests outside the local fixture server",
  ).toEqual([]);
  await ext.close();
  await server.close();
});

/** Captures downloads (anchor + blob) and clipboard writes inside the popup. */
async function captureOutputs(popup: Page) {
  await popup.evaluate(() => {
    const w = window as unknown as {
      __downloads: { name: string; bytes: number[] }[];
      __clipboard: string[];
    };
    w.__downloads = [];
    w.__clipboard = [];
    const urls = new Map<string, Blob>();
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob: Blob) => {
      const url = create(blob);
      urls.set(url, blob);
      return url;
    };
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      const blob = urls.get(this.href);
      if (blob)
        void blob.arrayBuffer().then((buffer) =>
          w.__downloads.push({
            name: this.download,
            bytes: [...new Uint8Array(buffer)],
          }),
        );
    };
    navigator.clipboard.writeText = async (text: string) => {
      w.__clipboard.push(text);
    };
  });
  return {
    downloads: async () => {
      await popup.waitForFunction(
        () =>
          (window as unknown as { __downloads: unknown[] }).__downloads.length >
          0,
      );
      return popup.evaluate(() => {
        const w = window as unknown as {
          __downloads: { name: string; bytes: number[] }[];
        };
        return w.__downloads.splice(0);
      });
    },
    clipboard: async () => {
      await popup.waitForFunction(
        () =>
          (window as unknown as { __clipboard: unknown[] }).__clipboard.length >
          0,
      );
      return popup.evaluate(() =>
        (window as unknown as { __clipboard: string[] }).__clipboard.splice(0),
      );
    },
  };
}

function unzipEntries(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (view.getUint32(end, true) !== 0x06054b50) end--;
  let pointer = view.getUint32(end + 16, true);
  const files = new Map<string, string>();
  for (let i = 0; i < view.getUint16(end + 10, true); i++) {
    const method = view.getUint16(pointer + 10, true);
    const compressed = view.getUint32(pointer + 20, true);
    const nameLength = view.getUint16(pointer + 28, true);
    const skip =
      view.getUint16(pointer + 30, true) + view.getUint16(pointer + 32, true);
    const local = view.getUint32(pointer + 42, true);
    const name = new TextDecoder().decode(
      bytes.subarray(pointer + 46, pointer + 46 + nameLength),
    );
    const start =
      local +
      30 +
      view.getUint16(local + 26, true) +
      view.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + compressed);
    files.set(
      name,
      new TextDecoder().decode(method === 8 ? inflateRawSync(data) : data),
    );
    pointer += 46 + nameLength + skip;
  }
  return files;
}

test("detects, names and previews tables; layout tables are kept but grouped", async () => {
  const page = await ext.context.newPage();
  await page.goto(`${server.origin}/standard.html`);
  const popup = await ext.openPopup(page);
  const list = popup.getByRole("listbox", { name: "Detected tables" });
  await expect(list.getByRole("option")).toHaveCount(4);
  const names = await list.getByRole("option").allInnerTexts();
  expect(names[0]).toContain("Quarterly prices");
  expect(names.join("\n")).not.toContain("Hidden caption");
  expect(names[1]).toContain("People");
  expect(names[2]).toContain("Layout");
  expect(names[3]).toContain("No rows");
  const preview = popup.getByRole("grid", { name: /Quarterly prices/ });
  await expect(preview.getByText("مرحبا 😀")).toBeVisible();
  await expect(popup.getByText("4 rows × 3 columns")).toBeVisible();
});

test("selecting a table scrolls it into view and previews the right data", async () => {
  const page = await ext.context.newPage();
  await page.goto(`${server.origin}/standard.html`);
  const popup = await ext.openPopup(page);
  expect(
    await page.evaluate(() => document.getElementById("scroller")!.scrollTop),
  ).toBe(0);
  await popup.getByRole("option", { name: /People/ }).click();
  await expect(
    popup.getByRole("grid", { name: /People/ }).getByText("Grace"),
  ).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => document.getElementById("scroller")!.scrollTop),
    )
    .toBeGreaterThan(100);
  // Keyboard: move back to the first table.
  await popup.getByRole("option", { name: /People/ }).press("ArrowUp");
  await expect(
    popup.getByRole("grid", { name: /Quarterly prices/ }),
  ).toBeVisible();
});

test("exports CSV, TSV, JSON, Markdown and XLSX from the popup", async () => {
  const page = await ext.context.newPage();
  await page.goto(`${server.origin}/standard.html`);
  const popup = await ext.openPopup(page);
  await expect(popup.getByText("Alpha")).toBeVisible();
  const out = await captureOutputs(popup);
  const download = async (label: string) => {
    await popup.getByRole("button", { name: "Export" }).click();
    await popup
      .getByRole("menuitem", { name: label, exact: false })
      .first()
      .click();
    const [file] = await out.downloads();
    return { name: file.name, bytes: new Uint8Array(file.bytes) };
  };

  const csv = await download("CSV");
  expect(csv.name).toBe("Quarterly prices.csv");
  expect([...csv.bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const csvText = new TextDecoder().decode(csv.bytes.slice(3));
  expect(csvText).toBe(
    'Product,Price,Change\r\nAlpha,10.50,+1.2%\r\n"Beta, Inc.",7,-0.4%\r\n"Gamma ""Γ""",\'=1+1,\'@risk\r\nمرحبا 😀,3,"line1\nline2"\r\n',
  );

  const tsv = new TextDecoder().decode((await download("TSV")).bytes.slice(3));
  expect(tsv.split("\r\n")[3]).toBe('"Gamma ""Γ"""\t\'=1+1\t\'@risk');

  const json = JSON.parse(
    new TextDecoder().decode((await download("JSON")).bytes),
  );
  expect(json[2]).toEqual({
    Product: 'Gamma "Γ"',
    Price: "=1+1",
    Change: "@risk",
  });

  const md = new TextDecoder().decode((await download("Markdown")).bytes);
  expect(md).toContain("| مرحبا 😀 | 3 | line1<br>line2 |");

  const xlsx = await download("Excel");
  expect(xlsx.name).toBe("Quarterly prices.xlsx");
  const sheet = unzipEntries(xlsx.bytes).get("xl/worksheets/sheet1.xml") ?? "";
  expect(sheet).toContain("مرحبا 😀");
  expect(sheet).toContain('<c r="B3"><v>7</v></c>');
  expect(sheet).not.toContain("<f>");
});

test("copies protected TSV to the clipboard from the popup", async () => {
  const page = await ext.context.newPage();
  await page.goto(`${server.origin}/standard.html`);
  const popup = await ext.openPopup(page);
  await expect(popup.getByText("Alpha")).toBeVisible();
  const out = await captureOutputs(popup);
  await popup.getByRole("button", { name: "Export" }).click();
  await popup.getByRole("menuitem", { name: /For spreadsheets/ }).click();
  const [text] = await out.clipboard();
  expect(text.split("\r\n")[0]).toBe("Product\tPrice\tChange");
  expect(text).toContain("'=1+1\t'@risk");
  await expect(popup.getByText(/Copied 4 rows/)).toBeVisible();
});

test("hostile content is read as text and never executed", async () => {
  const page = await ext.context.newPage();
  await page.goto(`${server.origin}/hostile.html`);
  const popup = await ext.openPopup(page);
  const grid = popup.getByRole("grid", { name: /Accounts/ });
  await expect(
    grid.getByText(`<img src=x onerror="document.title='pwned'">`),
  ).toBeVisible();
  await expect(grid.getByText("typed")).toBeVisible();
  const body = await popup.locator("body").innerText();
  expect(body).not.toContain("hunter2");
  expect(body).not.toContain("__pageScriptRan");
  expect(body).not.toContain("Hidden caption must not be used");
  // Cell text is rendered as text: no element or handler from the page exists in the popup.
  await expect(grid.locator("img, script, style, input")).toHaveCount(0);
  expect(await popup.title()).not.toBe("pwned");
  expect(await page.title()).not.toBe("pwned");
});

test("explains restricted pages instead of failing silently", async () => {
  const page = await ext.context.newPage();
  await page.goto("chrome://version");
  const popup = await ext.openPopup(page);
  // Without the "tabs" permission Chrome hides the URL, so the popup reports
  // the injection refusal instead of guessing.
  await expect(popup.getByText(/Browser page|Protected page/)).toBeVisible();
  await expect(
    popup.getByText(/can't be read by extensions|doesn't let extensions/),
  ).toBeVisible();
});

test("handles a page without tables and pages that change", async () => {
  const page = await ext.context.newPage();
  await page.goto(`${server.origin}/nothing.html`).catch(() => undefined);
  await page.setContent("<h1>No tables here</h1>");
  await page.goto(`${server.origin}/standard.html`);
  await page.evaluate(() =>
    document.querySelectorAll("table").forEach((t) => t.remove()),
  );
  const popup = await ext.openPopup(page);
  await expect(popup.getByText(/No tables/i).first()).toBeVisible();
  // A table appears later: the popup notices.
  await page.evaluate(() => {
    document.body.insertAdjacentHTML(
      "beforeend",
      "<h2>Late</h2><table><tr><th>A</th></tr><tr><td>1</td></tr></table>",
    );
  });
  await expect(popup.getByRole("option", { name: /Late/ })).toBeVisible({
    timeout: 15_000,
  });
});

test("works offline (no network needed)", async () => {
  const page = await ext.context.newPage();
  await page.goto(`${server.origin}/standard.html`);
  await ext.context.setOffline(true);
  const popup = await ext.openPopup(page);
  await expect(popup.getByText("Alpha")).toBeVisible();
  await popup.getByRole("button", { name: "Save" }).click();
  await expect(popup.getByText("Saved to workspace")).toBeVisible();
  await ext.context.setOffline(false);
});

test("on-page selection toolbar copies protected TSV", async () => {
  const page = await ext.context.newPage();
  await page.goto(`${server.origin}/standard.html`);
  await ext.context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: server.origin,
  });
  const popup = await ext.openPopup(page);
  await clickAndClosePopup(
    popup.getByRole("button", { name: "Select on page" }),
  );
  const ui = await overlay(page);
  await ui.waitForText(/Click a table to select it/);
  await page.locator("#prices td").first().click();
  await ui.click("Copy");
  await ui.waitForText(/Copied/);
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain("'=1+1\t'@risk");
  await page.keyboard.press("Escape");
  await expect.poll(() => ui.text()).not.toMatch(/Click a table/);
  await ui.detach();
});
