/**
 * The remaining tools (watermark, page numbers, forms, metadata, viewer,
 * settings) plus screenshots of every screen in light and dark themes and at
 * a narrow width. Screenshots go to e2e/.results/shots for review.
 */
import { expect, test, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { makeFormPdf, makePdf, pdfText } from "../tests/helpers";
import {
  addFiles,
  downloadResult,
  launch,
  makeImage,
  pdfFile,
  shot,
  type Session,
} from "./harness";

test("watermark, page numbers, forms, metadata and viewer", async () => {
  const session = await launch();
  try {
    let page = await session.open("watermark");
    await addFiles(page, [pdfFile("memo.pdf", await makePdf(2))]);
    await page.getByLabel("Text", { exact: true }).fill("DRAFT COPY");
    await page.getByRole("button", { name: "Add watermark" }).click();
    let out = await downloadResult(page);
    expect(
      (await pdfText(out.bytes)).every((t) => t.includes("DRAFT COPY")),
    ).toBe(true);
    await page.close();

    page = await session.open("page-numbers");
    await addFiles(page, [pdfFile("book.pdf", await makePdf(3))]);
    await page.getByRole("button", { name: "Add page numbers" }).click();
    out = await downloadResult(page);
    const texts = await pdfText(out.bytes);
    expect(texts[2]).toMatch(/\b3\b/);
    await page.close();

    page = await session.open("forms");
    await addFiles(page, [pdfFile("form.pdf", await makeFormPdf())]);
    await page.getByLabel("name", { exact: true }).fill("Ada Lovelace");
    await page.getByRole("button", { name: "Save filled PDF" }).click();
    out = await downloadResult(page);
    const form = (await PDFDocument.load(out.bytes)).getForm();
    expect(form.getTextField("name").getText()).toBe("Ada Lovelace");
    await page.close();

    page = await session.open("metadata");
    await addFiles(page, [
      pdfFile("info.pdf", await makePdf(1, { title: "Old" })),
    ]);
    const title = page.getByLabel("Title");
    await expect(title).toHaveValue("Old", { timeout: 30_000 });
    await title.fill("New title");
    await page.getByRole("button", { name: "Save metadata" }).click();
    out = await downloadResult(page);
    expect(
      (await PDFDocument.load(out.bytes, { updateMetadata: false })).getTitle(),
    ).toBe("New title");
    await page.close();

    page = await session.open("view");
    await addFiles(page, [
      pdfFile("read.pdf", await makePdf(3, { label: "Chapter" })),
    ]);
    await page.getByLabel("Search text").fill("Chapter 3");
    await expect(page.getByText(/1 of 1|1 \/ 1/).first()).toBeVisible({
      timeout: 30_000,
    });
    await page.close();

    expect(session.externalRequests).toEqual([]);
    expect(session.pageErrors).toEqual([]);
  } finally {
    await session.close();
  }
});

async function screens(session: Session, theme: string, narrow = false) {
  const tag = narrow ? `${theme}-narrow` : theme;
  const home = await session.open();
  await shot(home, `${tag}-home`);
  await home.close();

  const two = [
    pdfFile("quarterly-report.pdf", await makePdf(4, { label: "Report" })),
    pdfFile("appendix.pdf", await makePdf(3, { label: "Appendix" })),
  ];
  const one = [
    pdfFile("quarterly-report.pdf", await makePdf(4, { label: "Report" })),
  ];

  const capture = async (
    route: string,
    files: typeof two,
    after?: (p: Page) => Promise<void>,
  ) => {
    const page = await session.open(route);
    await shot(page, `${tag}-${route}-empty`);
    await addFiles(page, files);
    await page.waitForTimeout(800);
    if (after) await after(page);
    await shot(page, `${tag}-${route}`);
    await page.close();
  };

  await capture("merge", two, async (p) => {
    await p.getByRole("option").nth(1).click();
    await p.getByRole("button", { name: "Rotate right" }).click();
  });
  await capture("split", one);
  await capture("pdf-to-images", one);
  await capture("compress", one, async (p) => {
    await p.getByRole("button", { name: "Compress" }).click();
    await expect(p.getByTestId("compress-summary")).toBeVisible({
      timeout: 60_000,
    });
  });
  await capture("edit", one, async (p) => {
    await p.getByRole("button", { name: "Text", exact: true }).click();
    await p.getByTestId("edit-overlay").click({ position: { x: 40, y: 120 } });
  });
  await capture("forms", [pdfFile("form.pdf", await makeFormPdf())]);
  await capture("watermark", one);
  await capture("page-numbers", one);
  await capture("metadata", one);
  await capture("view", one);

  const images = await session.open("images-to-pdf");
  await shot(images, `${tag}-images-to-pdf-empty`);
  await addFiles(images, [
    {
      name: "photo-1.png",
      mimeType: "image/png",
      buffer: await makeImage(images, {
        width: 480,
        height: 320,
        type: "image/png",
      }),
    },
    {
      name: "photo-2.jpg",
      mimeType: "image/jpeg",
      buffer: await makeImage(images, {
        width: 320,
        height: 480,
        type: "image/jpeg",
        hue: 220,
      }),
    },
  ]);
  await images.waitForTimeout(500);
  await shot(images, `${tag}-images-to-pdf`);
  await images.close();

  const sign = await session.open("edit");
  await addFiles(sign, one);
  await sign.getByRole("button", { name: "Signature" }).click();
  await shot(sign, `${tag}-signature-dialog`);
  await sign.close();

  const settings = await session.open("settings");
  await shot(settings, `${tag}-settings`);
  await settings.close();

  const bad = await session.open("split");
  await addFiles(bad, [
    {
      name: "broken.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.7\nbroken"),
    },
  ]);
  await bad.waitForTimeout(800);
  await shot(bad, `${tag}-error`);
  await bad.close();
}

for (const theme of ["light", "dark"] as const) {
  test(`screenshots (${theme})`, async () => {
    test.setTimeout(240_000);
    const session = await launch({ colorScheme: theme });
    try {
      await screens(session, theme);
      expect(session.externalRequests).toEqual([]);
    } finally {
      await session.close();
    }
  });
}

test("screenshots (narrow, dark)", async () => {
  test.setTimeout(240_000);
  const session = await launch({
    colorScheme: "dark",
    viewport: { width: 420, height: 860 },
  });
  try {
    await screens(session, "dark", true);
  } finally {
    await session.close();
  }
});
