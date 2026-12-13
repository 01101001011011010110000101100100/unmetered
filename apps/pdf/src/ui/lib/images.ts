import { jpegOrientation } from "../../core/exif";
import { sniff, type FileKind } from "../../core/sniff";
import { canvasToBytes } from "../../pdfjs";

/**
 * Prepares an image for pdf-lib, which reads only JPEG and PNG and ignores
 * EXIF rotation. Rotated JPEGs and WebP/GIF/BMP are redrawn with the browser's
 * decoder (local, no network).
 */
export async function normalizeImage(bytes: Uint8Array): Promise<{
  bytes: Uint8Array;
  kind: FileKind;
  width: number;
  height: number;
}> {
  const kind = sniff(bytes);
  if (!["jpeg", "png", "webp", "gif", "bmp"].includes(kind))
    throw new Error("Not a supported image (JPG, PNG, WebP, GIF or BMP).");
  const type =
    kind === "jpeg"
      ? "image/jpeg"
      : kind === "png"
        ? "image/png"
        : `image/${kind}`;
  const bitmap = await createImageBitmap(
    new Blob([bytes as BlobPart], { type }),
    {
      imageOrientation: "from-image",
    },
  );
  try {
    const keep =
      kind === "png" || (kind === "jpeg" && jpegOrientation(bytes) === 1);
    if (keep)
      return { bytes, kind, width: bitmap.width, height: bitmap.height };
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas is unavailable.");
    context.drawImage(bitmap, 0, 0);
    const asJpeg = kind === "jpeg";
    const out = await canvasToBytes(
      canvas,
      asJpeg ? "image/jpeg" : "image/png",
      asJpeg ? 0.92 : undefined,
    );
    return {
      bytes: out,
      kind: asJpeg ? "jpeg" : "png",
      width: bitmap.width,
      height: bitmap.height,
    };
  } finally {
    bitmap.close();
  }
}

/** Renders text that the standard PDF fonts cannot encode into a PNG. */
export async function textToPng(
  text: string,
  options: {
    size: number;
    color: string;
    font: string;
    width: number;
    height: number;
    lineHeight: number;
    firstBaseline: number;
  },
): Promise<Uint8Array> {
  const scale = 4;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(options.width * scale));
  canvas.height = Math.max(1, Math.ceil(options.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is unavailable.");
  context.scale(scale, scale);
  context.fillStyle = options.color;
  context.font = `${options.size}px ${options.font}`;
  context.textBaseline = "alphabetic";
  text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .forEach((line, i) =>
      context.fillText(
        line,
        0,
        options.size * (options.firstBaseline + options.lineHeight * i),
      ),
    );
  return canvasToBytes(canvas, "image/png");
}
