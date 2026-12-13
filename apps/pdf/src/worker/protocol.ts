import type { PageRange } from "../core/ranges";
import type { CompressPreset, CompressStats } from "../pdf/compress";
import type { FieldValues, FormField } from "../pdf/forms";
import type { ImageInput, ImageLayout, RasterPage } from "../pdf/images";
import type { DocumentInfo, Metadata } from "../pdf/meta";
import type { PagePick, SourcePdf } from "../pdf/organize";
import type {
  PageEdits,
  PageNumberOptions,
  WatermarkOptions,
} from "../pdf/stamp";

/** Requests the PDF worker accepts, keyed by operation. */
export interface Ops {
  assemble: {
    in: { sources: SourcePdf[]; picks: PagePick[] };
    out: Uint8Array;
  };
  split: {
    in: { bytes: Uint8Array; ranges: PageRange[] };
    out: { start: number; end: number; bytes: Uint8Array }[];
  };
  images: {
    in: { images: ImageInput[]; layout: ImageLayout };
    out: Uint8Array;
  };
  rasters: { in: { pages: RasterPage[]; title?: string }; out: Uint8Array };
  edits: { in: { bytes: Uint8Array; edits: PageEdits[] }; out: Uint8Array };
  watermark: {
    in: { bytes: Uint8Array; options: WatermarkOptions };
    out: Uint8Array;
  };
  pageNumbers: {
    in: { bytes: Uint8Array; options: PageNumberOptions };
    out: Uint8Array;
  };
  readForm: {
    in: { bytes: Uint8Array };
    out: { fields: FormField[]; xfa: boolean };
  };
  fillForm: {
    in: { bytes: Uint8Array; values: FieldValues; flatten: boolean };
    out: { bytes: Uint8Array; warnings: string[] };
  };
  readInfo: { in: { bytes: Uint8Array }; out: DocumentInfo };
  writeMeta: {
    in: { bytes: Uint8Array; meta: Metadata; clearAll: boolean };
    out: Uint8Array;
  };
  compress: {
    in: { bytes: Uint8Array; preset: CompressPreset };
    out: { bytes: Uint8Array; stats: CompressStats };
  };
}

export type OpName = keyof Ops;

export interface JobRequest<K extends OpName = OpName> {
  op: K;
  input: Ops[K]["in"];
}

export type WorkerMessage =
  | { type: "progress"; done: number; total: number; label?: string }
  | { type: "done"; result: unknown }
  | { type: "error"; code: string; message: string };

const OPS: readonly string[] = [
  "assemble",
  "split",
  "images",
  "rasters",
  "edits",
  "watermark",
  "pageNumbers",
  "readForm",
  "fillForm",
  "readInfo",
  "writeMeta",
  "compress",
];

/** Validates the outer shape of a request received by the worker. */
export function isJobRequest(value: unknown): value is JobRequest {
  return (
    !!value &&
    typeof value === "object" &&
    typeof (value as JobRequest).op === "string" &&
    OPS.includes((value as JobRequest).op) &&
    !!(value as JobRequest).input &&
    typeof (value as JobRequest).input === "object"
  );
}

/** ArrayBuffers inside a result, so they can be transferred not copied. */
export function transferables(value: unknown, out: ArrayBuffer[] = []) {
  if (value instanceof Uint8Array) {
    if (value.buffer instanceof ArrayBuffer && !out.includes(value.buffer))
      out.push(value.buffer);
  } else if (Array.isArray(value)) value.forEach((v) => transferables(v, out));
  else if (value && typeof value === "object")
    Object.values(value).forEach((v) => transferables(v, out));
  return out;
}
