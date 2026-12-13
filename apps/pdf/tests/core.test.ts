import { describe, expect, it } from "vitest";
import { describeSaving, formatBytes } from "../src/core/format";
import {
  cornerBox,
  layoutImage,
  normalizeRotation,
  placeBox,
  renderScale,
  tileCenters,
  visualSize,
  visualToPdf,
} from "../src/core/geometry";
import {
  commit,
  deleteSlots,
  dropTarget,
  duplicateSlots,
  historyOf,
  moveSlots,
  nudgeSlots,
  redo,
  rotateSlots,
  slotsFor,
  undo,
} from "../src/core/pages";
import { formatPageNumber } from "../src/core/pagenumbers";
import { unpredictPng } from "../src/core/png-predictor";
import {
  describeIndexes,
  parsePageRanges,
  rangesToIndexes,
  rangesToPageSet,
  splitEvery,
} from "../src/core/ranges";
import {
  baseName,
  outputName,
  pageImageName,
  partName,
  sanitizeFileName,
} from "../src/core/naming";
import { admitFile, sniff } from "../src/core/sniff";
import { isWinAnsi } from "../src/core/winansi";
import { createZip, crc32, uniqueNames } from "../src/core/zip";
import { hexToRgb01 } from "../src/core/color";

const bytes = (...values: number[]) => new Uint8Array(values);
const text = (s: string) => new TextEncoder().encode(s);

describe("parsePageRanges", () => {
  it("parses lists, open ranges, keywords and descending ranges", () => {
    const r = parsePageRanges("1-3, 5; 8-, -2, last, 7-5", 10);
    expect(r.ok && r.ranges).toEqual([
      { start: 1, end: 3 },
      { start: 5, end: 5 },
      { start: 8, end: 10 },
      { start: 1, end: 2 },
      { start: 10, end: 10 },
      { start: 7, end: 5 },
    ]);
    const odd = parsePageRanges("odd", 5);
    expect(odd.ok && rangesToIndexes(odd.ranges)).toEqual([0, 2, 4]);
    const even = parsePageRanges("even", 5);
    expect(even.ok && rangesToIndexes(even.ranges)).toEqual([1, 3]);
    const all = parsePageRanges(" ALL ", 3);
    expect(all.ok && all.ranges).toEqual([{ start: 1, end: 3 }]);
    expect(parsePageRanges("2 - 4", 5).ok).toBe(true);
  });

  it("rejects empty, malformed, zero and out-of-range input", () => {
    for (const input of ["", "  ", ",", "a", "1-2-3", "1..3", "0", "3-x"])
      expect(parsePageRanges(input, 5).ok).toBe(false);
    const past = parsePageRanges("4-9", 5);
    expect(!past.ok && past.error).toMatch(/Page 9 does not exist/);
    expect(parsePageRanges("1", 0).ok).toBe(false);
    expect(parsePageRanges("1,".repeat(3000), 5).ok).toBe(false);
  });

  it("expands, de-duplicates and describes", () => {
    expect(rangesToIndexes([{ start: 3, end: 1 }])).toEqual([2, 1, 0]);
    expect(
      rangesToPageSet([
        { start: 3, end: 1 },
        { start: 2, end: 4 },
      ]),
    ).toEqual([0, 1, 2, 3]);
    expect(describeIndexes([4, 0, 1, 2, 2, 9])).toBe("1-3, 5, 10");
    expect(splitEvery(2, 5)).toEqual([
      { start: 1, end: 2 },
      { start: 3, end: 4 },
      { start: 5, end: 5 },
    ]);
    expect(splitEvery(0, 2)).toHaveLength(2);
  });
});

describe("file names", () => {
  it("cleans hostile names", () => {
    expect(sanitizeFileName('a<b>:"c/d\\e|f?*g\u0000')).toBe("a b c d e f g");
    expect(sanitizeFileName("CON")).toBe("CON_");
    expect(sanitizeFileName("...hidden...")).toBe("hidden");
    expect(sanitizeFileName("x".repeat(300))).toHaveLength(120);
    expect(baseName("C:\\docs\\Report.final.pdf")).toBe("Report.final");
    expect(baseName("../../.pdf")).toBe("pdf");
    expect(baseName("...")).toBe("document");
  });

  it("builds output names", () => {
    expect(outputName("Invoice.pdf", "merged", "pdf")).toBe(
      "Invoice-merged.pdf",
    );
    expect(partName("a.pdf", 1, 3)).toBe("a-pages-1-3.pdf");
    expect(partName("a.pdf", 4, 4)).toBe("a-page-4.pdf");
    expect(pageImageName("a.pdf", 7, 120, "png")).toBe("a-page-007.png");
  });
});

describe("sniff and admission", () => {
  it("identifies files by content", () => {
    expect(sniff(text("%PDF-1.7\n"))).toBe("pdf");
    expect(sniff(text("junk junk %PDF-1.4"))).toBe("pdf");
    expect(
      sniff(new Uint8Array([...new Uint8Array(2000), ...text("%PDF-1.4")])),
    ).toBe("unknown");
    expect(sniff(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("jpeg");
    expect(sniff(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe(
      "png",
    );
    expect(sniff(text("RIFF....WEBPVP8 "))).toBe("webp");
    expect(sniff(text("GIF89a"))).toBe("gif");
    expect(sniff(new Uint8Array())).toBe("unknown");
    expect(sniff(text("<html>"))).toBe("unknown");
  });

  it("applies size and count limits", () => {
    expect(admitFile("a", 0, 0, 0).ok).toBe(false);
    expect(admitFile("a", 300 * 2 ** 20, 0, 0).ok).toBe(false);
    expect(admitFile("a", 10, 0, 50).ok).toBe(false);
    expect(admitFile("a", 100 * 2 ** 20, 550 * 2 ** 20, 1).ok).toBe(false);
    expect(admitFile("a", 10, 0, 0).ok).toBe(true);
  });
});

describe("format", () => {
  it("formats sizes and honest savings", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(250 * 2 ** 20)).toBe("250 MB");
    expect(formatBytes(-1)).toBe("—");
    expect(describeSaving(1000, 400)).toMatchObject({
      smaller: true,
      percent: 60,
    });
    expect(describeSaving(1000, 1000).smaller).toBe(false);
    expect(describeSaving(1000, 1200).text).toMatch(/not smaller/);
    expect(describeSaving(100000, 99900).text).toMatch(/less than 1%/);
    expect(describeSaving(0, 0).smaller).toBe(false);
  });
});

describe("geometry", () => {
  const frame = { x: 0, y: 0, width: 600, height: 800, rotation: 0 };

  it("maps visual points to user space for every rotation", () => {
    expect(visualToPdf(frame, 10, 20)).toEqual({ x: 10, y: 780 });
    expect(visualToPdf({ ...frame, rotation: 90 }, 10, 20)).toEqual({
      x: 20,
      y: 10,
    });
    expect(visualToPdf({ ...frame, rotation: 180 }, 10, 20)).toEqual({
      x: 590,
      y: 20,
    });
    expect(visualToPdf({ ...frame, rotation: 270 }, 10, 20)).toEqual({
      x: 580,
      y: 790,
    });
    expect(visualToPdf({ ...frame, x: 50, y: 30 }, 0, 0)).toEqual({
      x: 50,
      y: 830,
    });
    expect(visualSize({ ...frame, rotation: -90 })).toEqual({
      width: 800,
      height: 600,
    });
    expect(normalizeRotation(-90)).toBe(270);
    expect(normalizeRotation(450)).toBe(90);
  });

  it("anchors boxes at their visual bottom-left", () => {
    const box = { x: 10, y: 20, width: 100, height: 50 };
    expect(placeBox(frame, box)).toMatchObject({ x: 10, y: 730, rotate: 0 });
    expect(placeBox({ ...frame, rotation: 90 }, box)).toMatchObject({
      x: 70,
      y: 10,
      rotate: 90,
    });
  });

  it("lays out images on fixed and fitted pages", () => {
    const fixed = layoutImage(2000, 1000, "a4", "auto", 36);
    expect(fixed.pageWidth).toBeCloseTo(841.89);
    expect(fixed.image.width).toBeCloseTo(841.89 - 72);
    expect(fixed.image.x).toBeCloseTo(36);
    const portrait = layoutImage(2000, 1000, "letter", "portrait", 0);
    expect(portrait.pageWidth).toBe(612);
    expect(portrait.image.width).toBeCloseTo(612);
    const fit = layoutImage(400, 300, "fit", "auto", 10);
    expect(fit).toMatchObject({ pageWidth: 420, pageHeight: 320 });
    const huge = layoutImage(6000, 4000, "fit", "auto", 0);
    expect(Math.max(huge.pageWidth, huge.pageHeight)).toBeCloseTo(1190.55);
    expect(layoutImage(0, 0, "a4", "auto", 0).image.width).toBeGreaterThan(0);
  });

  it("places corner labels, tiles and render scales", () => {
    expect(cornerBox(600, 800, "bottom-center", 40, 10, 20)).toEqual({
      x: 280,
      y: 770,
      width: 40,
      height: 10,
    });
    expect(cornerBox(600, 800, "top-right", 40, 10, 20).x).toBe(540);
    const tiles = tileCenters(600, 800, 200, 40);
    expect(tiles.length).toBeGreaterThan(4);
    expect(tiles.length).toBeLessThan(450);
    const normal = renderScale(612, 792, 150);
    expect(normal.clamped).toBe(false);
    expect(normal.width).toBe(1275);
    expect(renderScale(0.5, 0.5, 72).width).toBe(1);
    const big = renderScale(14400, 14400, 600);
    expect(big.clamped).toBe(true);
    expect(big.width * big.height).toBeLessThanOrEqual(40_000_001);
    expect(Math.max(big.width, big.height)).toBeLessThanOrEqual(16384);
  });
});

describe("page slots and history", () => {
  const slots = slotsFor("d", 5);
  const keys = (...i: number[]) => new Set(i.map((n) => slots[n].key));
  const order = (s: typeof slots) => s.map((x) => x.index);

  it("rotates, deletes and duplicates selected slots", () => {
    const rotated = rotateSlots(slots, keys(0, 2), -90);
    expect(rotated.map((s) => s.rotate)).toEqual([270, 0, 270, 0, 0]);
    expect(rotateSlots(rotated, keys(0), 90)[0].rotate).toBe(0);
    expect(order(deleteSlots(slots, keys(1, 3)))).toEqual([0, 2, 4]);
    const dup = duplicateSlots(slots, keys(1));
    expect(order(dup)).toEqual([0, 1, 1, 2, 3, 4]);
    expect(new Set(dup.map((s) => s.key)).size).toBe(6);
  });

  it("moves selections by drop target and by keyboard", () => {
    expect(order(moveSlots(slots, keys(3, 4), 0))).toEqual([3, 4, 0, 1, 2]);
    expect(order(moveSlots(slots, keys(0), 99))).toEqual([1, 2, 3, 4, 0]);
    expect(dropTarget(slots, keys(0), 3)).toBe(2);
    expect(
      order(moveSlots(slots, keys(0), dropTarget(slots, keys(0), 3))),
    ).toEqual([1, 2, 0, 3, 4]);
    expect(order(nudgeSlots(slots, keys(2), 1))).toEqual([0, 1, 3, 2, 4]);
    expect(order(nudgeSlots(slots, keys(0), -1))).toEqual([0, 1, 2, 3, 4]);
    expect(moveSlots(slots, new Set(), 0)).toBe(slots);
  });

  it("undoes and redoes with a bounded history", () => {
    let h = historyOf(1);
    h = commit(h, 2);
    h = commit(h, 3);
    h = undo(h);
    expect(h.present).toBe(2);
    h = redo(h);
    expect(h.present).toBe(3);
    expect(undo(historyOf(1)).present).toBe(1);
    let long = historyOf(0);
    for (let i = 1; i <= 80; i++) long = commit(long, i, 50);
    expect(long.past).toHaveLength(50);
  });
});

describe("small helpers", () => {
  it("formats page numbers", () => {
    expect(formatPageNumber("n", 3, 9)).toBe("3");
    expect(formatPageNumber("page-n-of-total", 3, 9)).toBe("Page 3 of 9");
    expect(formatPageNumber("n-of-total", 1, 2)).toBe("1 / 2");
  });

  it("checks WinAnsi text", () => {
    expect(isWinAnsi("Café — “quoted” €5\nline")).toBe(true);
    expect(isWinAnsi("日本語")).toBe(false);
    expect(isWinAnsi("emoji 😀")).toBe(false);
  });

  it("parses colours", () => {
    expect(hexToRgb01("#fff")).toEqual({ r: 1, g: 1, b: 1 });
    expect(hexToRgb01("#ff0000").r).toBe(1);
    expect(hexToRgb01("nope")).toEqual({ r: 0, g: 0, b: 0 });
  });

  it("reverses PNG predictors", () => {
    // 2x2 RGB-less gray image (1 channel): rows "Sub" then "Up".
    const data = bytes(1, 10, 5, 2, 1, 1);
    expect(unpredictPng(data, 2, 1, 8, 2)).toEqual(bytes(10, 15, 11, 16));
    // Paeth and Average.
    const paeth = unpredictPng(bytes(0, 10, 20, 4, 1, 1, 3, 0, 0), 2, 1, 8, 3);
    expect(paeth).toEqual(bytes(10, 20, 11, 21, 5, 13));
    expect(unpredictPng(bytes(9, 0, 0), 2, 1, 8, 1)).toBeNull();
    expect(unpredictPng(bytes(0), 2, 1, 8, 1)).toBeNull();
  });

  it("writes a valid stored ZIP", () => {
    expect(crc32(text("123456789"))).toBe(0xcbf43926);
    expect(uniqueNames(["a.png", "A.png", "../x/b.png"])).toEqual([
      "a.png",
      "A-2.png",
      "x/b.png",
    ]);
    const zip = createZip([{ name: "a.txt", data: text("hi") }]);
    const view = new DataView(zip.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50);
    // One entry; central directory = 46-byte header + 5-byte name.
    expect(view.getUint16(zip.length - 12, true)).toBe(1);
    expect(view.getUint32(zip.length - 10, true)).toBe(51);
  });
});

import { findInPieces } from "../src/core/search";
import { jpegOrientation } from "../src/core/exif";

describe("search and EXIF", () => {
  it("finds matches across text pieces, case-insensitively", () => {
    const pieces = [{ str: "Hello Wor" }, { str: "ld and hello" }, { str: "" }];
    const hits = findInPieces(pieces, "hello");
    expect(hits).toHaveLength(2);
    expect(hits[0]).toEqual([{ piece: 0, start: 0, end: 5 }]);
    expect(findInPieces(pieces, "wor ld")).toEqual([
      [
        { piece: 0, start: 6, end: 9 },
        { piece: 1, start: 0, end: 2 },
      ],
    ]);
    expect(findInPieces(pieces, "   ")).toEqual([]);
    expect(findInPieces([{ str: "aaaa" }], "a", 2)).toHaveLength(2);
  });

  it("reads JPEG orientation and tolerates junk", () => {
    const exif = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
      0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01, 0x01, 0x12,
      0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00,
    ]);
    expect(jpegOrientation(exif)).toBe(6);
    expect(
      jpegOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2])),
    ).toBe(1);
    expect(jpegOrientation(new Uint8Array([1, 2, 3]))).toBe(1);
    expect(jpegOrientation(exif.slice(0, 20))).toBe(1);
  });
});
