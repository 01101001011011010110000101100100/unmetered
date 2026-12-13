import {
  BlendMode,
  degrees,
  rgb,
  StandardFonts,
  type PDFDocument,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";
import { clamp, hexToRgb01 } from "../core/color";
import {
  cornerBox,
  normalizeRotation,
  placeBox,
  tileCenters,
  visualSize,
  visualToPdf,
  type Corner,
  type PageFrame,
  type Rect,
} from "../core/geometry";
import { formatPageNumber, type NumberFormat } from "../core/pagenumbers";
import { sniff } from "../core/sniff";
import { isWinAnsi, splitLines } from "../core/winansi";
import { PdfError } from "./errors";
import { openPdf } from "./load";
import type { Progress } from "./organize";
import { finalize } from "./sanitize";

export type FontId = "helvetica" | "helvetica-bold" | "times" | "courier";
const FONTS: Record<FontId, StandardFonts> = {
  helvetica: StandardFonts.Helvetica,
  "helvetica-bold": StandardFonts.HelveticaBold,
  times: StandardFonts.TimesRoman,
  courier: StandardFonts.Courier,
};

/** Baseline of the first line below the box top, as a share of font size.
 * The editor preview uses the same metrics (line-height 1.2). */
export const FIRST_BASELINE = 0.95;
export const LINE_HEIGHT = 1.2;

export type EditItem =
  | {
      type: "text";
      box: Rect;
      text: string;
      size: number;
      color: string;
      font: FontId;
      opacity?: number;
    }
  | { type: "image"; box: Rect; bytes: Uint8Array; opacity?: number }
  | {
      type: "rect" | "ellipse";
      box: Rect;
      stroke?: string;
      fill?: string;
      strokeWidth: number;
      opacity?: number;
    }
  | { type: "highlight"; box: Rect; color: string; opacity?: number }
  | {
      type: "line";
      from: { x: number; y: number };
      to: { x: number; y: number };
      color: string;
      strokeWidth: number;
      opacity?: number;
    };

export interface PageEdits {
  /** 0-based page index. */
  page: number;
  items: EditItem[];
}

export function frameOf(page: PDFPage): PageFrame {
  const box = page.getCropBox();
  return {
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    rotation: page.getRotation().angle,
  };
}

const color = (hex: string) => {
  const { r, g, b } = hexToRgb01(hex);
  return rgb(r, g, b);
};
const opacityOf = (value: number | undefined) => clamp(value ?? 1, 0, 1);

class Fonts {
  private cache = new Map<FontId, PDFFont>();
  constructor(private readonly doc: PDFDocument) {}
  async get(id: FontId): Promise<PDFFont> {
    let font = this.cache.get(id);
    if (!font) {
      font = await this.doc.embedFont(FONTS[id] ?? StandardFonts.Helvetica);
      this.cache.set(id, font);
    }
    return font;
  }
}

function checkText(text: string) {
  if (!isWinAnsi(text))
    throw new PdfError(
      "invalid-input",
      "This text has characters the standard PDF fonts cannot show.",
    );
}

async function drawItem(
  doc: PDFDocument,
  page: PDFPage,
  frame: PageFrame,
  item: EditItem,
  fonts: Fonts,
) {
  const rotate = normalizeRotation(frame.rotation);
  switch (item.type) {
    case "text": {
      checkText(item.text);
      const font = await fonts.get(item.font);
      const size = clamp(item.size, 2, 400);
      splitLines(item.text).forEach((line, i) => {
        if (!line) return;
        const at = visualToPdf(
          frame,
          item.box.x,
          item.box.y + size * (FIRST_BASELINE + LINE_HEIGHT * i),
        );
        page.drawText(line, {
          x: at.x,
          y: at.y,
          size,
          font,
          color: color(item.color),
          opacity: opacityOf(item.opacity),
          rotate: degrees(rotate),
        });
      });
      return;
    }
    case "image": {
      const kind = sniff(item.bytes);
      const image =
        kind === "png"
          ? await doc.embedPng(item.bytes)
          : kind === "jpeg"
            ? await doc.embedJpg(item.bytes)
            : null;
      if (!image) throw new PdfError("unsupported-image");
      const placed = placeBox(frame, item.box);
      page.drawImage(image, {
        ...placed,
        rotate: degrees(placed.rotate),
        opacity: opacityOf(item.opacity),
      });
      return;
    }
    case "highlight": {
      const placed = placeBox(frame, item.box);
      page.drawRectangle({
        ...placed,
        rotate: degrees(placed.rotate),
        color: color(item.color),
        opacity: opacityOf(item.opacity ?? 0.4),
        blendMode: BlendMode.Multiply,
      });
      return;
    }
    case "rect": {
      const placed = placeBox(frame, item.box);
      page.drawRectangle({
        ...placed,
        rotate: degrees(placed.rotate),
        color: item.fill ? color(item.fill) : undefined,
        borderColor: item.stroke ? color(item.stroke) : undefined,
        borderWidth: item.stroke ? clamp(item.strokeWidth, 0, 50) : 0,
        opacity: opacityOf(item.opacity),
        borderOpacity: opacityOf(item.opacity),
      });
      return;
    }
    case "ellipse": {
      const center = visualToPdf(
        frame,
        item.box.x + item.box.width / 2,
        item.box.y + item.box.height / 2,
      );
      const sideways = rotate % 180 !== 0;
      page.drawEllipse({
        x: center.x,
        y: center.y,
        xScale: (sideways ? item.box.height : item.box.width) / 2,
        yScale: (sideways ? item.box.width : item.box.height) / 2,
        color: item.fill ? color(item.fill) : undefined,
        borderColor: item.stroke ? color(item.stroke) : undefined,
        borderWidth: item.stroke ? clamp(item.strokeWidth, 0, 50) : 0,
        opacity: opacityOf(item.opacity),
        borderOpacity: opacityOf(item.opacity),
      });
      return;
    }
    case "line": {
      page.drawLine({
        start: visualToPdf(frame, item.from.x, item.from.y),
        end: visualToPdf(frame, item.to.x, item.to.y),
        thickness: clamp(item.strokeWidth, 0.25, 50),
        color: color(item.color),
        opacity: opacityOf(item.opacity),
        lineCap: 1,
      });
      return;
    }
  }
}

/** Applies text, images, signatures, highlights and shapes. */
export async function applyEdits(
  bytes: Uint8Array,
  edits: PageEdits[],
  progress: Progress = () => undefined,
): Promise<Uint8Array> {
  const doc = await openPdf(bytes);
  const pages = doc.getPages();
  const fonts = new Fonts(doc);
  for (let i = 0; i < edits.length; i++) {
    progress(i, edits.length, "Applying changes");
    const page = pages[edits[i].page];
    if (!page) throw new PdfError("invalid-input", "A page no longer exists.");
    const frame = frameOf(page);
    for (const item of edits[i].items)
      await drawItem(doc, page, frame, item, fonts);
  }
  return finalize(doc);
}

export interface WatermarkOptions {
  text: string;
  size: number;
  color: string;
  opacity: number;
  /** Counter-clockwise, as seen on the page. */
  angle: number;
  layout: "center" | "tile";
  font: FontId;
  /** 0-based pages; null = all. */
  pages: number[] | null;
}

export async function addWatermark(
  bytes: Uint8Array,
  options: WatermarkOptions,
  progress: Progress = () => undefined,
): Promise<Uint8Array> {
  const text = options.text.replace(/\s+/g, " ").trim();
  if (!text) throw new PdfError("invalid-input", "Enter watermark text.");
  checkText(text);
  const doc = await openPdf(bytes);
  const font = await new Fonts(doc).get(options.font);
  const size = clamp(options.size, 4, 400);
  const textWidth = font.widthOfTextAtSize(text, size);
  const capHeight = size * 0.7;
  const pages = doc.getPages();
  const targets = options.pages ?? pages.map((_, i) => i);
  targets.forEach((index, n) => {
    progress(n, targets.length, "Adding watermark");
    const page = pages[index];
    if (!page) return;
    const frame = frameOf(page);
    const { width, height } = visualSize(frame);
    const centers =
      options.layout === "tile"
        ? tileCenters(width, height, textWidth, capHeight)
        : [{ x: width / 2, y: height / 2 }];
    const angle = options.angle + normalizeRotation(frame.rotation);
    const rad = (angle * Math.PI) / 180;
    // Offset from the text's baseline start to its visual centre.
    const dx =
      (textWidth / 2) * Math.cos(rad) - (capHeight / 2) * Math.sin(rad);
    const dy =
      (textWidth / 2) * Math.sin(rad) + (capHeight / 2) * Math.cos(rad);
    for (const c of centers) {
      const center = visualToPdf(frame, c.x, c.y);
      page.drawText(text, {
        x: center.x - dx,
        y: center.y - dy,
        size,
        font,
        color: color(options.color),
        opacity: clamp(options.opacity, 0.02, 1),
        rotate: degrees(angle),
      });
    }
  });
  return finalize(doc);
}

export interface PageNumberOptions {
  format: NumberFormat;
  position: Corner;
  size: number;
  margin: number;
  color: string;
  font: FontId;
  /** Number shown on the first numbered page. */
  start: number;
  /** 0-based pages to number; null = all. */
  pages: number[] | null;
}

export async function addPageNumbers(
  bytes: Uint8Array,
  options: PageNumberOptions,
  progress: Progress = () => undefined,
): Promise<Uint8Array> {
  const doc = await openPdf(bytes);
  const font = await new Fonts(doc).get(options.font);
  const size = clamp(options.size, 4, 72);
  const pages = doc.getPages();
  const targets = options.pages ?? pages.map((_, i) => i);
  const start = Math.round(clamp(options.start, -1e6, 1e6));
  const total = start + targets.length - 1;
  targets.forEach((index, n) => {
    progress(n, targets.length, "Numbering pages");
    const page = pages[index];
    if (!page) return;
    const label = formatPageNumber(options.format, start + n, total);
    const frame = frameOf(page);
    const { width, height } = visualSize(frame);
    const textWidth = font.widthOfTextAtSize(label, size);
    const box = cornerBox(
      width,
      height,
      options.position,
      textWidth,
      size,
      clamp(options.margin, 0, Math.min(width, height) / 3),
    );
    const at = visualToPdf(frame, box.x, box.y + size * 0.8);
    page.drawText(label, {
      x: at.x,
      y: at.y,
      size,
      font,
      color: color(options.color),
      rotate: degrees(normalizeRotation(frame.rotation)),
    });
  });
  return finalize(doc);
}
