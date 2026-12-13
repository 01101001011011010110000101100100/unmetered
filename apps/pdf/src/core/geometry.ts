import { LIMITS } from "./limits";

/** Points (1/72 inch). */
export const PAGE_SIZES = {
  a4: { label: "A4", width: 595.28, height: 841.89 },
  letter: { label: "US Letter", width: 612, height: 792 },
  legal: { label: "US Legal", width: 612, height: 1008 },
  a3: { label: "A3", width: 841.89, height: 1190.55 },
  a5: { label: "A5", width: 419.53, height: 595.28 },
} as const;
export type PageSizeId = keyof typeof PAGE_SIZES | "fit";
export type Orientation = "auto" | "portrait" | "landscape";

export const MARGINS = { none: 0, small: 18, medium: 36, large: 72 } as const;
export type MarginId = keyof typeof MARGINS;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Places an image on a page. "fit" makes the page the image's size (1 px =
 * 1 pt, longest side capped at A3) plus margins; fixed sizes scale the image
 * to fit inside the margins and centre it.
 */
export function layoutImage(
  imageWidth: number,
  imageHeight: number,
  size: PageSizeId,
  orientation: Orientation,
  margin: number,
  dpi = 72,
  maxFitSide = 1190.55,
): { pageWidth: number; pageHeight: number; image: Rect } {
  let w = Math.max(1, imageWidth) * (72 / dpi);
  let h = Math.max(1, imageHeight) * (72 / dpi);
  if (size === "fit") {
    // A 4000 px photo at 72 DPI would be a 55-inch page; cap at A3.
    const shrink = Math.min(1, maxFitSide / Math.max(w, h));
    w *= shrink;
    h *= shrink;
    return {
      pageWidth: w + margin * 2,
      pageHeight: h + margin * 2,
      image: { x: margin, y: margin, width: w, height: h },
    };
  }
  const base = PAGE_SIZES[size];
  const landscape =
    orientation === "landscape" || (orientation === "auto" && w > h);
  const pageWidth = landscape ? base.height : base.width;
  const pageHeight = landscape ? base.width : base.height;
  const boxW = Math.max(1, pageWidth - margin * 2);
  const boxH = Math.max(1, pageHeight - margin * 2);
  const scale = Math.min(boxW / w, boxH / h);
  const width = w * scale;
  const height = h * scale;
  return {
    pageWidth,
    pageHeight,
    image: {
      x: (pageWidth - width) / 2,
      y: (pageHeight - height) / 2,
      width,
      height,
    },
  };
}

/** A page's visible box in PDF user space plus its /Rotate value. */
export interface PageFrame {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

export function normalizeRotation(angle: number): 0 | 90 | 180 | 270 {
  const r = (((Math.round(angle / 90) * 90) % 360) + 360) % 360;
  return r as 0 | 90 | 180 | 270;
}

/** Size of the page as the reader sees it (after /Rotate). */
export function visualSize(frame: PageFrame) {
  const r = normalizeRotation(frame.rotation);
  return r % 180 === 0
    ? { width: frame.width, height: frame.height }
    : { width: frame.height, height: frame.width };
}

/**
 * Converts a point measured from the top-left of the page *as displayed*
 * (points, y down) to PDF user space. Matches pdf.js
 * PageViewport.convertToPdfPoint at scale 1.
 */
export function visualToPdf(
  frame: PageFrame,
  u: number,
  v: number,
): { x: number; y: number } {
  const { x: bx, y: by, width: W, height: H } = frame;
  switch (normalizeRotation(frame.rotation)) {
    case 90:
      return { x: bx + v, y: by + u };
    case 180:
      return { x: bx + W - u, y: by + v };
    case 270:
      return { x: bx + W - v, y: by + H - u };
    default:
      return { x: bx + u, y: by + H - v };
  }
}

/**
 * Anchor and angle for drawing an upright box that appears at `box` (visual
 * coordinates, top-left origin). pdf-lib draws images/rectangles/text from
 * their bottom-left corner, rotated counter-clockwise by `rotate` degrees.
 */
export function placeBox(frame: PageFrame, box: Rect) {
  const anchor = visualToPdf(frame, box.x, box.y + box.height);
  return {
    x: anchor.x,
    y: anchor.y,
    width: box.width,
    height: box.height,
    rotate: normalizeRotation(frame.rotation),
  };
}

export type Corner =
  | "top-left"
  | "top-center"
  | "top-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

/** Visual box for a label of the given size at a page corner. */
export function cornerBox(
  pageWidth: number,
  pageHeight: number,
  corner: Corner,
  width: number,
  height: number,
  margin: number,
): Rect {
  const [vertical, horizontal] = corner.split("-") as [
    "top" | "bottom",
    "left" | "center" | "right",
  ];
  const x =
    horizontal === "left"
      ? margin
      : horizontal === "right"
        ? pageWidth - margin - width
        : (pageWidth - width) / 2;
  const y = vertical === "top" ? margin : pageHeight - margin - height;
  return { x, y, width, height };
}

/** Centres of repeated watermarks covering the page, in visual coordinates. */
export function tileCenters(
  pageWidth: number,
  pageHeight: number,
  stampWidth: number,
  stampHeight: number,
  gap = 1.6,
): { x: number; y: number }[] {
  const stepX = Math.max(40, stampWidth * gap);
  const stepY = Math.max(40, stampHeight * gap * 2.2);
  const out: { x: number; y: number }[] = [];
  let row = 0;
  for (let y = stepY / 2; y < pageHeight + stepY / 2; y += stepY, row++) {
    const offset = row % 2 ? stepX / 2 : 0;
    for (let x = stepX / 2 - offset; x < pageWidth + stepX / 2; x += stepX)
      out.push({ x, y });
    if (out.length > 400) break;
  }
  return out;
}

/**
 * Render scale for a page at a DPI, reduced if the bitmap would exceed the
 * pixel or canvas-side limits. `clamped` tells the UI to say so.
 */
export function renderScale(
  pageWidthPt: number,
  pageHeightPt: number,
  dpi: number,
  maxPixels: number = LIMITS.maxRenderPixels,
) {
  const wanted = Math.max(0.05, dpi / 72);
  const bySide = LIMITS.maxCanvasSide / Math.max(1, pageWidthPt, pageHeightPt);
  const byArea = Math.sqrt(maxPixels / Math.max(1, pageWidthPt * pageHeightPt));
  const scale = Math.min(wanted, bySide, byArea);
  return {
    scale,
    clamped: scale < wanted - 1e-9,
    width: Math.max(1, Math.floor(pageWidthPt * scale)),
    height: Math.max(1, Math.floor(pageHeightPt * scale)),
  };
}
