/**
 * Core user flows against the unpacked production build. Outputs are
 * downloaded and re-parsed with pdf-lib and pdf.js in Node.
 */
import { expect, test, type Page } from "@playwright/test";
import { PDFDocument, PDFName, PDFDict } from "pdf-lib";
import { makePdf, pdfText } from "../tests/helpers";
import {
  addFiles,
  downloadResult,
  launch,
  makeImage,
  pdfFile,
  pngSize,
  readStoredZip,
  type Session,
} from "./harness";

let session: Session;

test.beforeAll(async () => {
  session = await launch();
});

test.afterAll(async () => {
  expect(session.externalRequests).toEqual([]);
  expect(session.pageErrors).toEqual([]);
  await session.close();
});

const firstLines = async (bytes: Uint8Array) =>
  (await pdfText(bytes)).map((text) => text.trim().split("\n")[0]?.trim());

async function waitForPages(page: Page, count: number) {
  await expect(page.getByRole("option")).toHaveCount(count, {
    timeout: 30_000,
  });
}

test("toolbar button opens the app page", async () => {
  const blank = await session.context.newPage();
  await blank.goto("data:text/html,<title>start</title>");
  const opened = session.context.waitForEvent("page");
  await session.clickAction(blank);
  const app = await opened;
  await app.waitForLoadState();
  expect(app.url()).toBe(session.appUrl);
  await expect(app.getByRole("heading", { level: 1 })).toBeVisible();
  // A second click focuses the existing tab instead of opening another.
  const before = session.context.pages().length;
  await session.clickAction(blank);
  await app.waitForTimeout(500);
  expect(session.context.pages().length).toBe(before);
  await blank.close();
  await app.close();
});

test("merge two PDFs, then reorder, rotate and delete pages", async () => {
  const page = await session.open("merge");
  await addFiles(page, [
    pdfFile("alpha.pdf", await makePdf(2, { label: "Alpha" })),
    pdfFile("beta.pdf", await makePdf(3, { label: "Beta" })),
  ]);
  await waitForPages(page, 5);
  const tiles = page.getByRole("option");

  // A1 A2 B1 B2 B3 → rotate A1 right.
  await tiles.nth(0).click();
  await page.getByRole("button", { name: "Rotate right" }).click();
  await expect(tiles.nth(0)).toHaveAttribute(
    "aria-label",
    /rotated 90 degrees/,
  );
  // Delete A2 → A1 B1 B2 B3.
  await tiles.nth(1).click();
  await page.getByRole("button", { name: "Delete pages" }).click();
  await waitForPages(page, 4);
  // Move B3 one place earlier with the keyboard → A1 B1 B3 B2.
  await tiles.nth(3).click();
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(tiles.nth(2)).toHaveAttribute("aria-label", /beta\.pdf page 3/);
  // Undo and redo the move.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(tiles.nth(2)).toHaveAttribute("aria-label", /beta\.pdf page 2/);
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(tiles.nth(2)).toHaveAttribute("aria-label", /beta\.pdf page 3/);

  await page.getByRole("button", { name: "Merge into one PDF" }).click();
  const { name, bytes } = await downloadResult(page);
  expect(name).toBe("merged.pdf");
  const doc = await PDFDocument.load(bytes);
  expect(doc.getPageCount()).toBe(4);
  expect(doc.getPage(0).getRotation().angle).toBe(90);
  expect(doc.getPage(1).getRotation().angle).toBe(0);
  expect(await firstLines(bytes)).toEqual([
    "Alpha 1",
    "Beta 1",
    "Beta 3",
    "Beta 2",
  ]);
  await page.close();
});

test("drag and drop reorders pages", async () => {
  const page = await session.open("organize");
  await addFiles(page, [
    pdfFile("drag.pdf", await makePdf(3, { label: "Drag" })),
  ]);
  await waitForPages(page, 3);
  const tiles = page.getByRole("option");
  await tiles
    .nth(0)
    .dragTo(tiles.nth(2), { targetPosition: { x: 100, y: 40 } });
  await expect(tiles.nth(2)).toHaveAttribute("aria-label", /drag\.pdf page 1/);
  await page.getByRole("button", { name: "Save PDF" }).click();
  const { bytes } = await downloadResult(page);
  expect(await firstLines(bytes)).toEqual(["Drag 2", "Drag 3", "Drag 1"]);
  await page.close();
});

test("split by ranges into a ZIP of PDFs", async () => {
  const page = await session.open("split");
  await addFiles(page, [
    pdfFile("report.pdf", await makePdf(6, { label: "Part" })),
  ]);
  const ranges = page.getByLabel("Page ranges");
  await expect(ranges).toBeVisible({ timeout: 30_000 });
  await ranges.fill("1-2, 5-6");
  await page.getByRole("button", { name: "Split PDF" }).click();
  const { name, bytes } = await downloadResult(page);
  expect(name).toMatch(/\.zip$/);
  const entries = readStoredZip(bytes);
  expect([...entries.keys()]).toHaveLength(2);
  const parts = [...entries.values()];
  expect(await firstLines(parts[0])).toEqual(["Part 1", "Part 2"]);
  expect(await firstLines(parts[1])).toEqual(["Part 5", "Part 6"]);

  // Every N pages.
  await page.getByRole("radio", { name: "Every N pages" }).click();
  await page.getByLabel("Pages per file").fill("4");
  await page.getByRole("button", { name: "Split PDF" }).click();
  const every = readStoredZip((await downloadResult(page)).bytes);
  const counts = await Promise.all(
    [...every.values()].map(async (b) =>
      (await PDFDocument.load(b)).getPageCount(),
    ),
  );
  expect(counts).toEqual([4, 2]);
  await page.close();
});

test("convert images to PDF", async () => {
  const page = await session.open("images-to-pdf");
  const png = await makeImage(page, {
    width: 400,
    height: 300,
    type: "image/png",
  });
  const jpg = await makeImage(page, {
    width: 300,
    height: 500,
    type: "image/jpeg",
    hue: 200,
  });
  await addFiles(page, [
    { name: "wide.png", mimeType: "image/png", buffer: png },
    { name: "tall.jpg", mimeType: "image/jpeg", buffer: jpg },
  ]);
  await expect(page.getByText("2 images, one per page")).toBeVisible();
  await page.getByLabel("Page size").selectOption("fit");
  await page.getByRole("button", { name: "Create PDF" }).click();
  const { bytes } = await downloadResult(page);
  const doc = await PDFDocument.load(bytes);
  expect(doc.getPageCount()).toBe(2);
  const sizes = doc.getPages().map((p) => p.getSize());
  expect(sizes[0].width).toBeGreaterThan(sizes[0].height);
  expect(sizes[1].height).toBeGreaterThan(sizes[1].width);
  await page.close();
});

test("convert PDF pages to PNG and to a ZIP of JPGs", async () => {
  const page = await session.open("pdf-to-images");
  await addFiles(page, [
    pdfFile("pages.pdf", await makePdf(3, { size: [288, 432] })),
  ]);
  const pages = page.getByLabel("Pages", { exact: true });
  await expect(pages).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("Resolution").selectOption("150");
  await pages.fill("2");
  await page.getByRole("button", { name: /^Convert 1 page/ }).click();
  const single = await downloadResult(page);
  expect(single.name).toMatch(/\.png$/);
  expect(pngSize(single.bytes)).toEqual({ width: 600, height: 900 });

  await page.getByRole("radio", { name: "JPG" }).click();
  await pages.fill("all");
  await page.getByRole("button", { name: /^Convert 3 pages/ }).click();
  const zip = await downloadResult(page);
  const entries = readStoredZip(zip.bytes);
  expect(entries.size).toBe(3);
  for (const data of entries.values())
    expect([data[0], data[1]]).toEqual([0xff, 0xd8]);
  await page.close();
});

test("compress reports honest before and after sizes", async () => {
  let page = await session.open("compress");
  const png = await makeImage(page, {
    width: 1600,
    height: 1200,
    type: "image/png",
    noise: true,
  });
  const doc = await PDFDocument.create();
  const image = await doc.embedPng(png);
  const p = doc.addPage([612, 459]);
  p.drawImage(image, { x: 0, y: 0, width: 612, height: 459 });
  const original = await doc.save();

  await addFiles(page, [pdfFile("photo.pdf", original)]);
  await page.getByRole("button", { name: "Compress" }).click();
  const summary = page.getByTestId("compress-summary");
  await expect(summary).toBeVisible({ timeout: 60_000 });
  await expect(summary).toContainText(/smaller/i);
  const { bytes } = await downloadResult(page);
  expect(bytes.length).toBeLessThan(original.length * 0.8);
  expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);

  // A text-only file cannot shrink: the app says so and offers no output.
  await page.close();
  page = await session.open("compress");
  await addFiles(page, [pdfFile("text.pdf", await makePdf(1))]);
  await page.getByRole("button", { name: "Compress" }).click();
  await expect(page.getByText(/could not be made smaller/)).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByTestId("result")).toHaveCount(0);
  await page.close();
});

test("add text and a typed signature", async () => {
  const page = await session.open("edit");
  await addFiles(page, [
    pdfFile("contract.pdf", await makePdf(1, { size: [612, 792] })),
  ]);
  const overlay = page.getByTestId("edit-overlay");
  await expect(overlay).toBeVisible({ timeout: 30_000 });

  await page.getByRole("button", { name: "Text", exact: true }).click();
  await overlay.click({ position: { x: 60, y: 200 } });
  const text = page.locator("textarea");
  await expect(text).toHaveValue("Your text");
  await text.fill("Approved by E2E");

  await page.getByRole("button", { name: "Signature" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: "Type" }).click();
  await dialog.getByLabel("Your name").fill("Pat Example");
  await dialog.getByRole("button", { name: "Use signature" }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole("button", { name: /^Apply 2 changes/ }).click();
  const { bytes } = await downloadResult(page);
  const out = await PDFDocument.load(bytes);
  expect(out.getPageCount()).toBe(1);
  const xobjects = out
    .getPage(0)
    .node.Resources()
    ?.lookupMaybe(PDFName.of("XObject"), PDFDict);
  expect(xobjects?.keys().length ?? 0).toBeGreaterThanOrEqual(1);
  const [content] = await pdfText(bytes);
  expect(content).toContain("Approved by E2E");
  await page.close();
});

test("rejects files that are not PDFs and explains why", async () => {
  const page = await session.open("split");
  await addFiles(page, [
    {
      name: "fake.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("hello"),
    },
  ]);
  await expect(page.getByText(/not a PDF/i).first()).toBeVisible();
  await page.close();
});
