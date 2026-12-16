import { expect, test, type Page } from "@playwright/test";
import {
  clickAndClosePopup,
  launchExtension,
  startServer,
  tempProfile,
  type ExtensionSession,
  type FixtureServer,
} from "./harness";

let server: FixtureServer;

test.beforeEach(async () => {
  server = await startServer();
});
test.afterEach(async () => {
  await server.close();
});

async function saveFromPopup(ext: ExtensionSession, tableName?: RegExp) {
  const page = await ext.context.newPage();
  await page.goto(`${server.origin}/standard.html`);
  const popup = await ext.openPopup(page);
  if (tableName) await popup.getByRole("option", { name: tableName }).click();
  await expect(popup.getByRole("button", { name: "Save" })).toBeEnabled();
  await popup.getByRole("button", { name: "Save" }).click();
  await expect(popup.getByText("Saved to workspace")).toBeVisible();
  return { page, popup };
}

const grid = (ws: Page) => ws.getByRole("grid");
const cell = (ws: Page, text: string) =>
  grid(ws).getByRole("gridcell", { name: text, exact: true });

async function exportCsv(ws: Page): Promise<string> {
  await ws.getByRole("button", { name: "Export" }).click();
  const [download] = await Promise.all([
    ws.waitForEvent("download"),
    ws.getByRole("menuitem", { name: /^CSV/ }).click(),
  ]);
  expect(await download.failure()).toBeNull();
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream())
    chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  return text.replace(/^\uFEFF/, "");
}

test("Open in the popup toast opens that exact table in the workspace", async () => {
  const ext = await launchExtension();
  try {
    const { popup } = await saveFromPopup(ext, /People/);
    const opened = ext.context.waitForEvent("page");
    await clickAndClosePopup(
      popup.getByRole("button", { name: "Open", exact: true }),
    );
    const ws = await opened;
    await ws.waitForLoadState();
    expect(ws.url()).toMatch(/workspace\.html#[\w-]+$/);
    await expect(ws.getByRole("heading", { name: "People" })).toBeVisible();
    await expect(cell(ws, "Grace")).toBeVisible();
    expect(ext.externalRequests).toEqual([]);
  } finally {
    await ext.close();
  }
});

/**
 * Saves tables through the real popup, then restarts the browser on the same
 * profile. (Driving the popup over a second CDP connection resets Chromium's
 * download handling for that session, so download tests run after a restart.)
 */
async function seededSession(...tables: (RegExp | undefined)[]) {
  const profile = tempProfile();
  const seed = await launchExtension({ userDataDir: profile.dir });
  for (const table of tables) await saveFromPopup(seed, table);
  await seed.close();
  const ext = await launchExtension({ userDataDir: profile.dir });
  return {
    ext,
    close: async () => {
      await ext.close();
      try {
        profile.remove();
      } catch {
        // Chromium may hold a lock briefly on Windows.
      }
    },
  };
}

test("edits, undo/redo, search, sort, selection, columns and cleanup; export matches the view", async () => {
  const session = await seededSession(undefined);
  const ext = session.ext;
  try {
    const ws = await ext.workspace();
    await expect(cell(ws, "Alpha")).toBeVisible();

    // Inline edit.
    await cell(ws, "Alpha").dblclick();
    const editor = ws.getByRole("textbox", { name: /Edit Product, row 1/ });
    await editor.fill("Alpha Prime");
    await editor.press("Enter");
    await expect(cell(ws, "Alpha Prime")).toBeVisible();

    // Escape cancels an edit without changing anything.
    await cell(ws, "10.50").dblclick();
    await ws.getByRole("textbox", { name: /Edit Price, row 1/ }).fill("999");
    await ws.keyboard.press("Escape");
    await expect(cell(ws, "10.50")).toBeVisible();
    await expect(cell(ws, "999")).toHaveCount(0);

    // Undo / redo with the keyboard (one step per edit).
    await cell(ws, "Beta, Inc.").click();
    await ws.keyboard.press("Control+z");
    await expect(cell(ws, "Alpha")).toBeVisible();
    await ws.keyboard.press("Control+y");
    await expect(cell(ws, "Alpha Prime")).toBeVisible();

    // Typing on a selected cell starts editing it.
    await cell(ws, "7").click();
    await ws.keyboard.type("8");
    await ws.keyboard.press("Enter");
    await expect(cell(ws, "8")).toBeVisible();

    // Sort by a column header.
    await ws
      .getByRole("columnheader", { name: /^Price/ })
      .getByRole("button")
      .first()
      .click();
    await expect(
      ws.getByRole("columnheader", { name: /^Price/ }),
    ).toHaveAttribute("aria-sort", "ascending");
    await expect(ws.getByText(/Sorted by/)).toBeVisible();

    // Global search.
    await ws
      .getByRole("searchbox", { name: "Search all visible columns" })
      .fill("gamma");
    await expect(ws.getByText("1 of 4 rows")).toBeVisible();
    await ws
      .getByRole("searchbox", { name: "Search all visible columns" })
      .fill("");

    // Column filter from the header menu.
    await ws.getByRole("columnheader", { name: /^Change/ }).hover();
    await ws.getByRole("button", { name: "Column options for Change" }).click();
    await ws.getByRole("menuitem", { name: "Filter…" }).click();
    await ws.getByRole("textbox", { name: "Filter Change" }).fill("%");
    await expect(ws.getByText("2 of 4 rows")).toBeVisible();
    await ws.getByRole("button", { name: "Remove filter on Change" }).click();

    // Select and delete rows, then undo.
    await ws.getByRole("checkbox", { name: "Select row 1" }).click();
    await ws.getByRole("checkbox", { name: "Select row 2" }).click();
    await expect(ws.getByText("2 rows selected")).toBeVisible();
    await ws.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(ws.getByText("2 rows · 3 columns")).toBeVisible();
    await ws.getByRole("button", { name: "Undo" }).click();
    await expect(ws.getByText("4 rows · 3 columns")).toBeVisible();

    // Hide a column; the export only contains visible columns in view order.
    await ws.getByRole("button", { name: /Columns/ }).click();
    await ws.getByRole("checkbox", { name: "Show Change" }).click();
    await ws.keyboard.press("Escape");
    await expect(ws.getByRole("columnheader", { name: /^Change/ })).toHaveCount(
      0,
    );

    // Find and replace.
    await ws.getByRole("button", { name: "Clean up" }).click();
    await ws.getByRole("menuitem", { name: /Find and replace/ }).click();
    await ws.getByLabel("Find", { exact: true }).fill("Prime");
    await ws.getByLabel("Replace", { exact: true }).fill("One");
    await ws.getByRole("button", { name: "Replace all" }).click();
    await expect(ws.getByText("Replaced in 1 cell.")).toBeVisible();
    await ws
      .getByRole("button", { name: "Close", exact: true })
      .first()
      .click();
    await expect(cell(ws, "Alpha One")).toBeVisible();

    const csv = await exportCsv(ws);
    expect(csv.split("\r\n")).toEqual([
      "Product,Price",
      `"Gamma ""Γ""",'=1+1`,
      "مرحبا 😀,3",
      `"Beta, Inc.",8`,
      "Alpha One,10.50",
      "",
    ]);

    // Reset restores the captured table (and is itself undoable).
    await ws.getByRole("button", { name: /Reset/ }).click();
    await ws.getByRole("button", { name: "Reset", exact: true }).last().click();
    await expect(cell(ws, "Alpha")).toBeVisible();
    await expect(
      ws.getByRole("columnheader", { name: /^Change/ }),
    ).toBeVisible();
    expect(ext.externalRequests).toEqual([]);
  } finally {
    await session.close();
  }
});

test("removes duplicates and empty rows with undo", async () => {
  const ext = await launchExtension();
  try {
    await saveFromPopup(ext, /People/);
    const ws = await ext.workspace();
    await expect(cell(ws, "Grace")).toBeVisible();
    await expect(ws.getByText("3 rows · 2 columns")).toBeVisible();
    await ws.getByRole("button", { name: "Clean up" }).click();
    await ws
      .getByRole("menuitem", { name: "Remove duplicate rows", exact: true })
      .click();
    await expect(ws.getByText("Removed 1 duplicate row")).toBeVisible();
    await expect(ws.getByText("2 rows · 2 columns")).toBeVisible();
    await ws.keyboard.press("Control+z");
    await expect(ws.getByText("3 rows · 2 columns")).toBeVisible();
    // Dedupe on selected columns only.
    await ws.getByRole("button", { name: "Clean up" }).click();
    await ws
      .getByRole("menuitem", { name: /Remove duplicates by columns/ })
      .click();
    await ws.getByRole("checkbox", { name: "Name" }).click();
    await ws.getByRole("button", { name: "Remove duplicates" }).click();
    await expect(ws.getByText("2 rows · 2 columns")).toBeVisible();
  } finally {
    await ext.close();
  }
});

test("edits persist across reloads and a browser restart; rename, delete and clear", async () => {
  const profile = tempProfile();
  let ext: ExtensionSession | undefined;
  try {
    ext = await launchExtension({ userDataDir: profile.dir });
    await saveFromPopup(ext);
    await saveFromPopup(ext, /People/);
    let ws = await ext.workspace();
    const sidebar = () =>
      ws.getByRole("complementary", { name: "Saved tables" });
    await sidebar()
      .getByRole("button", { name: /^Quarterly prices/ })
      .click();
    await cell(ws, "Alpha").dblclick();
    await ws.getByRole("textbox", { name: /Edit Product/ }).fill("Persisted");
    await ws.keyboard.press("Enter");
    // The sidebar marks the table as edited once the change is stored.
    await expect(
      sidebar().getByRole("button", { name: /^Quarterly prices.*edited/ }),
    ).toBeVisible();
    await ws.reload();
    await expect(cell(ws, "Persisted")).toBeVisible();
    await ext.close();
    ext = undefined;

    ext = await launchExtension({ userDataDir: profile.dir });
    ws = await ext.workspace();
    await sidebar()
      .getByRole("button", { name: /^Quarterly prices/ })
      .click();
    await expect(cell(ws, "Persisted")).toBeVisible();
    await expect(ws.getByText("Edited", { exact: true })).toBeVisible();

    // Rename from the title.
    await ws
      .getByRole("button", { name: "Quarterly prices", exact: true })
      .click();
    await ws.getByRole("textbox", { name: "Table name" }).fill("Prices 2024");
    await ws.keyboard.press("Enter");
    await expect(
      ws.getByRole("heading", { name: "Prices 2024" }),
    ).toBeVisible();
    await expect(sidebar().getByText("Prices 2024")).toBeVisible();

    // Delete one table (with confirmation).
    await sidebar().getByRole("listitem").filter({ hasText: "People" }).hover();
    await ws.getByRole("button", { name: "Actions for People" }).click();
    await ws.getByRole("menuitem", { name: "Delete" }).click();
    await expect(
      ws.getByRole("dialog", { name: "Delete this table?" }),
    ).toBeVisible();
    await ws
      .getByRole("dialog")
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await expect(sidebar().getByText("People")).toHaveCount(0);
    await expect(ws.getByText("1 table saved")).toBeVisible();

    // Clear everything (with confirmation; cancel first).
    await ws.getByRole("button", { name: "Delete all saved tables" }).click();
    await ws
      .getByRole("dialog")
      .getByRole("button", { name: "Cancel" })
      .click();
    await expect(ws.getByText("1 table saved")).toBeVisible();
    await ws.getByRole("button", { name: "Delete all saved tables" }).click();
    await ws
      .getByRole("dialog")
      .getByRole("button", { name: "Delete all", exact: true })
      .click();
    await expect(
      ws.getByText("No saved tables", { exact: true }),
    ).toBeVisible();
    expect(ext.externalRequests).toEqual([]);
  } finally {
    await ext?.close();
    try {
      profile.remove();
    } catch {
      // Chromium may still hold a lock briefly on Windows; the OS temp cleaner removes it.
    }
  }
});

test("theme setting applies in the workspace and is keyboard reachable", async () => {
  const ext = await launchExtension({ colorScheme: "light" });
  try {
    const ws = await ext.workspace();
    await expect(
      ws.getByText("No saved tables", { exact: true }),
    ).toBeVisible();
    await ws.getByRole("button", { name: "Settings" }).focus();
    await ws.keyboard.press("Enter");
    await ws.getByRole("radio", { name: "Dark" }).click();
    await expect(ws.locator("html")).toHaveAttribute("data-theme", "dark");
    const background = await ws.evaluate(
      () => getComputedStyle(document.body).backgroundColor,
    );
    expect(background).toBe("rgb(16, 18, 23)");
    await ws.getByRole("radio", { name: "Light" }).click();
    await expect(ws.locator("html")).toHaveAttribute("data-theme", "light");
  } finally {
    await ext.close();
  }
});

test("sidebar resizes by drag and keyboard, and the width persists", async () => {
  const ext = await launchExtension();
  try {
    await saveFromPopup(ext);
    const ws = await ext.workspace();
    await ws.setViewportSize({ width: 1280, height: 800 });
    const sidebar = ws.getByRole("complementary", { name: "Saved tables" });
    const handle = ws.getByRole("separator", { name: "Resize sidebar" });
    await expect(sidebar).toBeVisible();
    const before = (await sidebar.boundingBox())!.width;
    expect(Math.round(before)).toBe(264);

    const box = (await handle.boundingBox())!;
    await ws.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await ws.mouse.down();
    await ws.mouse.move(box.x + 100, box.y + box.height / 2, { steps: 5 });
    await ws.mouse.up();
    await expect
      .poll(async () => Math.round((await sidebar.boundingBox())!.width))
      .toBeGreaterThan(340);

    await handle.focus();
    await ws.keyboard.press("Home");
    await expect
      .poll(async () => Math.round((await sidebar.boundingBox())!.width))
      .toBe(200);
    await ws.keyboard.press("ArrowRight");
    await expect(handle).toHaveAttribute("aria-valuenow", "220");

    await ws.reload();
    await expect
      .poll(async () => Math.round((await sidebar.boundingBox())!.width))
      .toBe(220);
    await handle.dblclick();
    await expect(handle).toHaveAttribute("aria-valuenow", "264");
  } finally {
    await ext.close();
  }
});
