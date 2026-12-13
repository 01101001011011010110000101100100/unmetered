import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  type PDFDocument,
  type PDFObject,
} from "pdf-lib";
import { unpredictPng } from "../core/png-predictor";
import { openPdf } from "./load";
import type { Progress } from "./organize";
import { finalize } from "./sanitize";

export interface CompressPreset {
  /** Longest side, in pixels, an image is reduced to. */
  maxSide: number;
  /** JPEG quality 0-1. */
  quality: number;
}

export const PRESETS = {
  strong: { maxSide: 1200, quality: 0.5 },
  balanced: { maxSide: 1800, quality: 0.68 },
  light: { maxSide: 2600, quality: 0.82 },
} satisfies Record<string, CompressPreset>;
export type PresetId = keyof typeof PRESETS;

/** Pixels handed to the encoder. */
export type EncoderInput =
  | { kind: "jpeg"; bytes: Uint8Array }
  | {
      kind: "raw";
      /** 8-bit samples, 1 (gray) or 3 (RGB) per pixel. */
      samples: Uint8Array;
      channels: 1 | 3;
      width: number;
      height: number;
    };

/** Re-encodes an image as JPEG no larger than maxSide. Browser: canvas. */
export type JpegEncoder = (
  input: EncoderInput,
  maxSide: number,
  quality: number,
) => Promise<{ bytes: Uint8Array; width: number; height: number } | null>;

export interface CompressStats {
  images: number;
  recompressed: number;
  skipped: number;
  savedBytes: number;
}

const N = (name: string) => PDFName.of(name);

function nameOf(doc: PDFDocument, value: PDFObject | undefined) {
  const v = value ? doc.context.lookup(value) : undefined;
  return v instanceof PDFName ? v.asString() : undefined;
}

function numberOf(doc: PDFDocument, value: PDFObject | undefined) {
  const v = value ? doc.context.lookup(value) : undefined;
  return v instanceof PDFNumber ? v.asNumber() : undefined;
}

/** Channels of a colour space we can convert (gray or RGB), else null. */
function channelsOf(
  doc: PDFDocument,
  value: PDFObject | undefined,
): 1 | 3 | null {
  const cs = value ? doc.context.lookup(value) : undefined;
  if (cs instanceof PDFName) {
    if (cs.asString() === "/DeviceRGB") return 3;
    if (cs.asString() === "/DeviceGray") return 1;
    return null;
  }
  if (cs instanceof PDFArray && cs.size() === 2) {
    if (nameOf(doc, cs.get(0)) !== "/ICCBased") return null;
    const profile = doc.context.lookup(cs.get(1));
    const dict =
      profile instanceof PDFRawStream
        ? profile.dict
        : profile instanceof PDFDict
          ? profile
          : undefined;
    const n = numberOf(doc, dict?.get(N("N")));
    return n === 3 ? 3 : n === 1 ? 1 : null;
  }
  return null;
}

/** The single filter of a stream, or "none"; null for filter chains. */
function filterOf(doc: PDFDocument, dict: PDFDict): string | null {
  const f = doc.context.lookup(dict.get(N("Filter")));
  if (f === undefined) return "none";
  if (f instanceof PDFName) return f.asString();
  if (f instanceof PDFArray) {
    if (f.size() === 0) return "none";
    if (f.size() === 1) return nameOf(doc, f.get(0)) ?? null;
  }
  return null;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function decodeParms(doc: PDFDocument, dict: PDFDict) {
  let parms = doc.context.lookup(dict.get(N("DecodeParms")));
  if (parms instanceof PDFArray) parms = doc.context.lookup(parms.get(0));
  if (!(parms instanceof PDFDict)) return { predictor: 1 };
  return {
    predictor: numberOf(doc, parms.get(N("Predictor"))) ?? 1,
    colors: numberOf(doc, parms.get(N("Colors"))),
    bits: numberOf(doc, parms.get(N("BitsPerComponent"))),
    columns: numberOf(doc, parms.get(N("Columns"))),
  };
}

/** Images used as masks by other images must stay lossless. */
function maskRefs(doc: PDFDocument): Set<string> {
  const refs = new Set<string>();
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue;
    for (const key of ["SMask", "Mask"]) {
      const value = object.dict.get(N(key));
      if (value instanceof PDFRef) refs.add(value.toString());
    }
  }
  return refs;
}

/**
 * Re-encodes embedded photos as smaller JPEGs. Only images we can decode
 * exactly are touched: 8-bit gray/RGB with no Decode array, stored as JPEG,
 * Flate (with or without PNG predictors) or uncompressed. Masks, CMYK,
 * indexed, JPEG 2000 and JBIG2 images are left alone. A new image replaces
 * the old one only when it is smaller.
 */
export async function compressImages(
  bytes: Uint8Array,
  preset: CompressPreset,
  encode: JpegEncoder,
  progress: Progress = () => undefined,
): Promise<{ bytes: Uint8Array; stats: CompressStats }> {
  const doc = await openPdf(bytes);
  const masks = maskRefs(doc);
  const candidates: [PDFRef, PDFRawStream][] = [];
  for (const [ref, object] of doc.context.enumerateIndirectObjects())
    if (
      object instanceof PDFRawStream &&
      nameOf(doc, object.dict.get(N("Subtype"))) === "/Image"
    )
      candidates.push([ref, object]);

  const stats: CompressStats = {
    images: candidates.length,
    recompressed: 0,
    skipped: 0,
    savedBytes: 0,
  };
  for (let i = 0; i < candidates.length; i++) {
    progress(i, candidates.length, `Image ${i + 1} of ${candidates.length}`);
    const [ref, stream] = candidates[i];
    const replaced = await recompressOne(
      doc,
      ref,
      stream,
      masks,
      preset,
      encode,
    ).catch(() => null);
    if (replaced === null) stats.skipped++;
    else {
      stats.recompressed++;
      stats.savedBytes += replaced;
    }
  }
  progress(candidates.length, candidates.length, "Saving");
  return { bytes: await finalize(doc, { touch: false }), stats };
}

/** Returns bytes saved, or null when the image was left unchanged. */
async function recompressOne(
  doc: PDFDocument,
  ref: PDFRef,
  stream: PDFRawStream,
  masks: Set<string>,
  preset: CompressPreset,
  encode: JpegEncoder,
): Promise<number | null> {
  const dict = stream.dict;
  if (masks.has(ref.toString())) return null;
  const mask = doc.context.lookup(dict.get(N("ImageMask")));
  if (mask && mask.toString() === "true") return null;
  if (dict.has(N("Decode"))) return null;
  const width = numberOf(doc, dict.get(N("Width")));
  const height = numberOf(doc, dict.get(N("Height")));
  const bits = numberOf(doc, dict.get(N("BitsPerComponent")));
  if (!width || !height || bits !== 8) return null;
  if (width * height > 40_000_000) return null;
  const channels = channelsOf(doc, dict.get(N("ColorSpace")));
  if (!channels) return null;
  const original = stream.contents;
  // Small images rarely shrink and are often icons where JPEG artefacts show.
  if (original.length < 20_000) return null;

  const filter = filterOf(doc, dict);
  let input;
  if (filter === "/DCTDecode") {
    input = { kind: "jpeg" as const, bytes: original };
  } else if (filter === "/FlateDecode" || filter === "none") {
    let samples = filter === "none" ? original : await inflate(original);
    const parms = decodeParms(doc, dict);
    if (parms.predictor >= 10) {
      const restored = unpredictPng(
        samples,
        parms.columns ?? width,
        parms.colors ?? channels,
        parms.bits ?? 8,
        height,
      );
      if (!restored) return null;
      samples = restored;
    } else if (parms.predictor !== 1) return null;
    if (samples.length < width * height * channels) return null;
    input = { kind: "raw" as const, samples, channels, width, height };
  } else return null;

  const result = await encode(input, preset.maxSide, preset.quality);
  if (!result || result.bytes.length >= original.length * 0.95) return null;

  const next = doc.context.stream(result.bytes, {
    Type: "XObject",
    Subtype: "Image",
    Width: result.width,
    Height: result.height,
    ColorSpace: "DeviceRGB",
    BitsPerComponent: 8,
    Filter: "DCTDecode",
  });
  // Keep keys that still apply (soft mask, intent, interpolation, metadata).
  for (const key of ["SMask", "Intent", "Interpolate", "Metadata", "OC"]) {
    const value = dict.get(N(key));
    if (value !== undefined) next.dict.set(N(key), value);
  }
  doc.context.assign(ref, next);
  return original.length - result.bytes.length;
}
