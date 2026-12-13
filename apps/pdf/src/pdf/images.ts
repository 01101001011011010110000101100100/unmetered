import { LIMITS } from "../core/limits";
import {
  layoutImage,
  type Orientation,
  type PageSizeId,
} from "../core/geometry";
import { sniff } from "../core/sniff";
import { PdfError } from "./errors";
import { newPdf } from "./load";
import type { Progress } from "./organize";
import { finalize } from "./sanitize";

export interface ImageInput {
  /** JPEG or PNG bytes (other formats are converted before this point). */
  bytes: Uint8Array;
}

export interface ImageLayout {
  size: PageSizeId;
  orientation: Orientation;
  /** Points. */
  margin: number;
}

export async function imagesToPdf(
  images: ImageInput[],
  layout: ImageLayout,
  progress: Progress = () => undefined,
): Promise<Uint8Array> {
  if (images.length === 0)
    throw new PdfError("invalid-input", "Add at least one image.");
  if (images.length > LIMITS.maxImages)
    throw new PdfError(
      "invalid-input",
      `Up to ${LIMITS.maxImages} images can go into one PDF.`,
    );
  const doc = await newPdf();
  for (let i = 0; i < images.length; i++) {
    progress(i, images.length, `Image ${i + 1} of ${images.length}`);
    const kind = sniff(images[i].bytes);
    let image;
    try {
      if (kind === "jpeg") image = await doc.embedJpg(images[i].bytes);
      else if (kind === "png") image = await doc.embedPng(images[i].bytes);
      else throw new PdfError("unsupported-image");
    } catch (error) {
      if (error instanceof PdfError) throw error;
      throw new PdfError(
        "unsupported-image",
        `Image ${i + 1} could not be read. It may be damaged.`,
      );
    }
    const placed = layoutImage(
      image.width,
      image.height,
      layout.size,
      layout.orientation,
      layout.margin,
    );
    const page = doc.addPage([placed.pageWidth, placed.pageHeight]);
    page.drawImage(image, placed.image);
  }
  progress(images.length, images.length, "Saving");
  return finalize(doc);
}

export interface RasterPage {
  /** JPEG bytes of the rendered page. */
  jpeg: Uint8Array;
  /** Page size as displayed, in points. */
  width: number;
  height: number;
}

/** Rebuilds a document from rendered page images (rasterize compression). */
export async function pdfFromRasters(
  pages: RasterPage[],
  title: string | undefined,
  progress: Progress = () => undefined,
): Promise<Uint8Array> {
  const doc = await newPdf();
  if (title) doc.setTitle(title);
  for (let i = 0; i < pages.length; i++) {
    progress(i, pages.length, "Building pages");
    const image = await doc.embedJpg(pages[i].jpeg);
    const page = doc.addPage([pages[i].width, pages[i].height]);
    page.drawImage(image, {
      x: 0,
      y: 0,
      width: pages[i].width,
      height: pages[i].height,
    });
  }
  return finalize(doc);
}
