import type { JpegEncoder } from "../pdf/compress";

/** JPEG re-encoder for workers: createImageBitmap + OffscreenCanvas. */
export const canvasEncoder: JpegEncoder = async (input, maxSide, quality) => {
  let bitmap: ImageBitmap;
  if (input.kind === "jpeg") {
    // EXIF orientation is ignored inside PDFs, so it must be ignored here too.
    bitmap = await createImageBitmap(
      new Blob([input.bytes as BlobPart], { type: "image/jpeg" }),
      { imageOrientation: "none" },
    );
  } else {
    const { samples, channels, width, height } = input;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let p = 0, s = 0, d = 0; p < width * height; p++, d += 4) {
      if (channels === 3) {
        rgba[d] = samples[s++];
        rgba[d + 1] = samples[s++];
        rgba[d + 2] = samples[s++];
      } else {
        rgba[d] = rgba[d + 1] = rgba[d + 2] = samples[s++];
      }
      rgba[d + 3] = 255;
    }
    bitmap = await createImageBitmap(new ImageData(rgba, width, height));
  }
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
    return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height };
  } finally {
    bitmap.close();
  }
};
