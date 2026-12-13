import { PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { compressImages, PRESETS, type JpegEncoder } from "../src/pdf/compress";
import { PdfError, toPdfError } from "../src/pdf/errors";
import { fillForm, flattenForm, readForm } from "../src/pdf/forms";
import { imagesToPdf, pdfFromRasters } from "../src/pdf/images";
import { openPdf } from "../src/pdf/load";
import { readInfo, writeMetadata } from "../src/pdf/meta";
import { assemble, split } from "../src/pdf/organize";
import { stripActiveContent } from "../src/pdf/sanitize";
import { addPageNumbers, addWatermark, applyEdits } from "../src/pdf/stamp";
import { visualToPdf } from "../src/core/geometry";
import {
  makeEncryptedPdf,
  makeFormPdf,
  makeHostilePdf,
  makePdf,
  pdfText,
} from "./helpers";

const load = (bytes: Uint8Array) =>
  PDFDocument.load(bytes, { updateMetadata: false });
const rotations = async (bytes: Uint8Array) =>
  (await load(bytes)).getPages().map((p) => p.getRotation().angle);

async function code(promise: Promise<unknown>) {
  try {
    await promise;
    return "ok";
  } catch (error) {
    return error instanceof PdfError ? error.code : `other: ${String(error)}`;
  }
}

// 1x1 red PNG and a tiny baseline JPEG.
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
  ),
  (c) => c.charCodeAt(0),
);
const JPEG = Uint8Array.from(
  atob(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
  ),
  (c) => c.charCodeAt(0),
);

describe("opening untrusted files", () => {
  it("rejects empty, non-PDF, corrupt and encrypted files with clear codes", async () => {
    expect(await code(openPdf(new Uint8Array()))).toBe("not-pdf");
    expect(await code(openPdf(new TextEncoder().encode("<html></html>")))).toBe(
      "not-pdf",
    );
    expect(
      await code(
        openPdf(new TextEncoder().encode("%PDF-1.7\n garbage \u0000\u0001")),
      ),
    ).toMatch(/corrupt|empty/);
    expect(await code(openPdf(makeEncryptedPdf()))).toBe("encrypted");
    const empty = await (
      await PDFDocument.create()
    ).save({ addDefaultPage: false });
    expect(await code(openPdf(empty))).toBe("empty");
  });

  it("maps unknown errors to safe messages", () => {
    expect(toPdfError(new Error("secret internals")).message).not.toMatch(
      /secret/,
    );
    expect(
      toPdfError(new RangeError("Array buffer allocation failed")).code,
    ).toBe("too-large");
    expect(toPdfError({ code: "encrypted", message: "m" }).code).toBe(
      "encrypted",
    );
  });
});

describe("organize", () => {
  it("merges, reorders, rotates, duplicates and drops pages", async () => {
    const a = await makePdf(3, { label: "A" });
    const b = await makePdf(2, { label: "B", rotate: 90 });
    const out = await assemble(
      [
        { id: "a", bytes: a },
        { id: "b", bytes: b },
      ],
      [
        { docId: "b", index: 1 },
        { docId: "a", index: 0, rotate: 90 },
        { docId: "a", index: 2, rotate: 270 },
        { docId: "a", index: 2 },
        { docId: "b", index: 0, rotate: 90 },
      ],
    );
    expect(await rotations(out)).toEqual([90, 90, 270, 0, 180]);
    expect(await pdfText(out)).toEqual(["B 2", "A 1", "A 3", "A 3", "B 1"]);
    const info = await load(out);
    expect(info.getProducer()).toBe("Unmetered PDF");
  });

  it("validates picks", async () => {
    const a = await makePdf(1);
    expect(await code(assemble([{ id: "a", bytes: a }], []))).toBe(
      "invalid-input",
    );
    expect(
      await code(assemble([{ id: "a", bytes: a }], [{ docId: "a", index: 5 }])),
    ).toBe("invalid-input");
    expect(
      await code(
        assemble([{ id: "a", bytes: a }], [{ docId: "zz", index: 0 }]),
      ),
    ).toBe("invalid-input");
  });

  it("splits by ranges", async () => {
    const src = await makePdf(5);
    const parts = await split(src, [
      { start: 1, end: 2 },
      { start: 5, end: 3 },
    ]);
    expect(parts.map((p) => [p.start, p.end])).toEqual([
      [1, 2],
      [5, 3],
    ]);
    expect(await pdfText(parts[1].bytes)).toEqual([
      "Page 5",
      "Page 4",
      "Page 3",
    ]);
    expect(await code(split(src, [{ start: 4, end: 9 }]))).toBe(
      "invalid-input",
    );
  });

  it("handles a 600-page document", async () => {
    const big = await makePdf(600);
    const picks = Array.from({ length: 600 }, (_, i) => ({
      docId: "big",
      index: 599 - i,
    }));
    const started = performance.now();
    const out = await assemble([{ id: "big", bytes: big }], picks);
    const doc = await load(out);
    expect(doc.getPageCount()).toBe(600);
    expect(performance.now() - started).toBeLessThan(20_000);
    const parts = await split(big, [{ start: 1, end: 600 }]);
    expect((await load(parts[0].bytes)).getPageCount()).toBe(600);
  }, 60_000);
});

describe("active content", () => {
  it("strips scripts, launch actions and open actions from outputs", async () => {
    const hostile = await makeHostilePdf();
    const doc = await PDFDocument.load(hostile);
    expect(stripActiveContent(doc)).toBeGreaterThanOrEqual(5);
    // Every output path runs the sanitizer.
    const stamped = await addPageNumbers(hostile, {
      format: "n",
      position: "bottom-center",
      size: 10,
      margin: 20,
      color: "#000000",
      font: "helvetica",
      start: 1,
      pages: null,
    });
    const raw = new TextDecoder("latin1").decode(stamped);
    for (const marker of ["/JavaScript", "/Launch", "/OpenAction", "/AA"])
      expect(raw).not.toContain(marker);
    const merged = await assemble(
      [{ id: "h", bytes: hostile }],
      [{ docId: "h", index: 0 }],
    );
    expect(new TextDecoder("latin1").decode(merged)).not.toContain(
      "/JavaScript",
    );
  });
});

describe("images to PDF", () => {
  it("embeds JPEG and PNG in order with the chosen layout", async () => {
    const out = await imagesToPdf([{ bytes: JPEG }, { bytes: PNG }], {
      size: "a4",
      orientation: "portrait",
      margin: 36,
    });
    const doc = await load(out);
    expect(doc.getPageCount()).toBe(2);
    expect(doc.getPage(0).getWidth()).toBeCloseTo(595.28);
    const fit = await load(
      await imagesToPdf([{ bytes: PNG }], {
        size: "fit",
        orientation: "auto",
        margin: 0,
      }),
    );
    expect(fit.getPage(0).getWidth()).toBe(1);
  });

  it("rejects unsupported and damaged images", async () => {
    expect(
      await code(
        imagesToPdf([{ bytes: new TextEncoder().encode("GIF89a") }], {
          size: "a4",
          orientation: "auto",
          margin: 0,
        }),
      ),
    ).toBe("unsupported-image");
    expect(
      await code(
        imagesToPdf([{ bytes: PNG.slice(0, 20) }], {
          size: "a4",
          orientation: "auto",
          margin: 0,
        }),
      ),
    ).toBe("unsupported-image");
    expect(
      await code(
        imagesToPdf([], { size: "a4", orientation: "auto", margin: 0 }),
      ),
    ).toBe("invalid-input");
  });

  it("builds a document from rendered pages", async () => {
    const out = await pdfFromRasters(
      [{ jpeg: JPEG, width: 200, height: 100 }],
      "Scan",
    );
    const doc = await load(out);
    expect(doc.getPage(0).getSize()).toEqual({ width: 200, height: 100 });
    expect(doc.getTitle()).toBe("Scan");
  });
});

describe("stamping", () => {
  it("adds text, images, shapes and highlights that re-parse", async () => {
    const src = await makePdf(2);
    const out = await applyEdits(src, [
      {
        page: 1,
        items: [
          {
            type: "text",
            box: { x: 20, y: 20, width: 200, height: 40 },
            text: "Signed by Ada\nLine two",
            size: 14,
            color: "#1d4ed8",
            font: "helvetica",
          },
          {
            type: "image",
            box: { x: 20, y: 100, width: 80, height: 30 },
            bytes: PNG,
          },
          {
            type: "rect",
            box: { x: 10, y: 10, width: 50, height: 50 },
            stroke: "#ff0000",
            strokeWidth: 2,
          },
          {
            type: "ellipse",
            box: { x: 10, y: 10, width: 50, height: 30 },
            fill: "#00ff00",
            strokeWidth: 0,
          },
          {
            type: "highlight",
            box: { x: 0, y: 0, width: 100, height: 20 },
            color: "#facc15",
          },
          {
            type: "line",
            from: { x: 0, y: 0 },
            to: { x: 100, y: 100 },
            color: "#000",
            strokeWidth: 1,
          },
        ],
      },
    ]);
    const text = await pdfText(out);
    expect(text[1]).toContain("Signed by Ada");
    expect(text[1]).toContain("Line two");
    expect(text[0]).not.toContain("Signed");
  });

  it("refuses text the standard fonts cannot encode and bad pages", async () => {
    const src = await makePdf(1);
    const item = {
      type: "text" as const,
      box: { x: 0, y: 0, width: 10, height: 10 },
      text: "日本",
      size: 12,
      color: "#000",
      font: "helvetica" as const,
    };
    expect(await code(applyEdits(src, [{ page: 0, items: [item] }]))).toBe(
      "invalid-input",
    );
    expect(await code(applyEdits(src, [{ page: 4, items: [] }]))).toBe(
      "invalid-input",
    );
  });

  it("adds watermarks on chosen pages, including rotated pages", async () => {
    const src = await makePdf(3, { rotate: 90 });
    const out = await addWatermark(src, {
      text: "CONFIDENTIAL",
      size: 40,
      color: "#ff0000",
      opacity: 0.3,
      angle: 45,
      layout: "center",
      font: "helvetica-bold",
      pages: [0, 2],
    });
    const text = await pdfText(out);
    expect(text[0]).toContain("CONFIDENTIAL");
    expect(text[1]).not.toContain("CONFIDENTIAL");
    expect(text[2]).toContain("CONFIDENTIAL");
    expect(
      await code(
        addWatermark(src, {
          text: "  ",
          size: 10,
          color: "#000",
          opacity: 1,
          angle: 0,
          layout: "center",
          font: "helvetica",
          pages: null,
        }),
      ),
    ).toBe("invalid-input");
  });

  it("numbers pages from a start value", async () => {
    const src = await makePdf(3);
    const out = await addPageNumbers(src, {
      format: "page-n-of-total",
      position: "bottom-right",
      size: 10,
      margin: 24,
      color: "#333333",
      font: "helvetica",
      start: 5,
      pages: [1, 2],
    });
    const text = await pdfText(out);
    expect(text[0]).not.toContain("of");
    expect(text[1]).toContain("Page 5 of 6");
    expect(text[2]).toContain("Page 6 of 6");
  });
});

describe("visual coordinates match pdf.js", () => {
  it.each([0, 90, 180, 270])("rotation %i", async (rotate) => {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const bytes = await makePdf(1, { size: [300, 500], rotate });
    const task = pdfjs.getDocument({ data: bytes, verbosity: 0 });
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    const frame = { x: 0, y: 0, width: 300, height: 500, rotation: rotate };
    for (const [u, v] of [
      [0, 0],
      [37, 81],
      [viewport.width, viewport.height],
    ]) {
      const [x, y] = viewport.convertToPdfPoint(u, v);
      const mine = visualToPdf(frame, u, v);
      expect(mine.x).toBeCloseTo(x, 6);
      expect(mine.y).toBeCloseTo(y, 6);
    }
    await task.destroy();
  });
});

describe("forms", () => {
  it("reads, fills and flattens AcroForm fields", async () => {
    const src = await makeFormPdf();
    const { fields, xfa } = await readForm(src);
    expect(xfa).toBe(false);
    expect(fields.map((f) => [f.name, f.kind])).toEqual([
      ["name", "text"],
      ["agree", "checkbox"],
      ["color", "dropdown"],
      ["size", "radio"],
      ["tags", "list"],
      ["locked", "text"],
    ]);
    expect(fields.find((f) => f.name === "locked")?.readOnly).toBe(true);
    const filled = await fillForm(
      src,
      {
        name: "Ada Lovelace",
        agree: true,
        color: "Green",
        size: "L",
        tags: ["a", "c"],
        locked: "changed",
        missing: "x",
      },
      { flatten: false },
    );
    expect(filled.warnings).toEqual([]);
    const after = await readForm(filled.bytes);
    const values = Object.fromEntries(
      after.fields.map((f) => [f.name, f.value]),
    );
    expect(values).toMatchObject({
      name: "Ada Lovelace",
      agree: true,
      color: "Green",
      size: "L",
      tags: ["a", "c"],
      locked: "fixed",
    });
    const flat = await fillForm(src, { name: "Grace" }, { flatten: true });
    expect((await readForm(flat.bytes)).fields).toHaveLength(0);
    expect((await pdfText(flat.bytes))[0]).toContain("Grace");
    expect(
      (await readForm((await flattenForm(src)).bytes)).fields,
    ).toHaveLength(0);
  });

  it("keeps values the font cannot draw and warns instead of failing", async () => {
    const src = await makeFormPdf();
    const out = await fillForm(src, { name: "東京" }, { flatten: true });
    expect(out.warnings[0]).toMatch(/not flattened/);
    const after = await readForm(out.bytes);
    expect(after.fields.find((f) => f.name === "name")?.value).toBe("東京");
  });

  it("returns no fields for a document without a form", async () => {
    expect((await readForm(await makePdf(1))).fields).toEqual([]);
  });
});

describe("metadata", () => {
  it("reads, writes and clears", async () => {
    const src = await makePdf(1, { title: "Old" });
    expect((await readInfo(src)).title).toBe("Old");
    const out = await writeMetadata(
      src,
      {
        title: "New title",
        author: "Ada",
        subject: "Tests",
        keywords: "one, two",
        creator: "c",
        producer: "p",
      },
      { clearAll: false },
    );
    const info = await readInfo(out);
    expect(info).toMatchObject({
      title: "New title",
      author: "Ada",
      subject: "Tests",
      producer: "p",
      pageCount: 1,
      hasXmp: false,
    });
    expect(info.keywords).toContain("two");
    const cleared = await readInfo(
      await writeMetadata(out, info, { clearAll: true }),
    );
    expect(cleared.title).toBe("");
    expect(cleared.author).toBe("");
  });
});

describe("image recompression", () => {
  async function pdfWithRawImage(size = 400) {
    const doc = await PDFDocument.create();
    const page = doc.addPage([size, size]);
    const samples = new Uint8Array(size * size * 3);
    for (let i = 0; i < samples.length; i++) samples[i] = (i * 7919) % 251;
    const stream = doc.context.stream(samples, {
      Type: "XObject",
      Subtype: "Image",
      Width: size,
      Height: size,
      ColorSpace: "DeviceRGB",
      BitsPerComponent: 8,
    });
    const ref = doc.context.register(stream);
    page.node.setXObject(PDFName.of("Im1"), ref);
    // A CMYK image we must leave alone.
    const cmyk = doc.context.stream(new Uint8Array(size * size * 4), {
      Type: "XObject",
      Subtype: "Image",
      Width: size,
      Height: size,
      ColorSpace: "DeviceCMYK",
      BitsPerComponent: 8,
    });
    page.node.setXObject(PDFName.of("Im2"), doc.context.register(cmyk));
    return doc.save({ useObjectStreams: false });
  }

  it("replaces decodable images only when the result is smaller", async () => {
    const src = await pdfWithRawImage();
    const calls: string[] = [];
    const encoder: JpegEncoder = async (input, maxSide) => {
      calls.push(input.kind);
      if (input.kind === "raw")
        expect(input.samples.length).toBe(400 * 400 * 3);
      const side = Math.min(maxSide, 400);
      return { bytes: JPEG, width: side, height: side };
    };
    const { bytes, stats } = await compressImages(src, PRESETS.strong, encoder);
    expect(stats).toMatchObject({ images: 2, recompressed: 1, skipped: 1 });
    expect(calls).toEqual(["raw"]);
    // The 640 KB CMYK image stays; the 480 KB RGB one becomes a tiny JPEG.
    expect(bytes.length).toBeLessThan(src.length - 400_000);
    const doc = await PDFDocument.load(bytes);
    const filters = [...doc.context.enumerateIndirectObjects()]
      .map(([, o]) => o)
      .filter((o): o is PDFRawStream => o instanceof PDFRawStream)
      .map((o) => o.dict.get(PDFName.of("Filter"))?.toString());
    expect(filters).toContain("/DCTDecode");
  });

  it("keeps the original image when the encoder cannot shrink it", async () => {
    const src = await pdfWithRawImage();
    const bigger: JpegEncoder = async () => ({
      bytes: new Uint8Array(1_000_000),
      width: 400,
      height: 400,
    });
    const { stats } = await compressImages(src, PRESETS.light, bigger);
    expect(stats.recompressed).toBe(0);
    const failing: JpegEncoder = async () => {
      throw new Error("decode failed");
    };
    expect(
      (await compressImages(src, PRESETS.light, failing)).stats.skipped,
    ).toBe(2);
  });

  it("handles documents without images", async () => {
    const { stats } = await compressImages(
      await makePdf(2),
      PRESETS.balanced,
      async () => null,
    );
    expect(stats.images).toBe(0);
  });
});
