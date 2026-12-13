import { LIMITS } from "./limits";
import { formatBytes } from "./format";

export type FileKind =
  | "pdf"
  | "jpeg"
  | "png"
  | "webp"
  | "gif"
  | "bmp"
  | "unknown";

/** Identifies a file by its bytes, never by its name or MIME type. */
export function sniff(bytes: Uint8Array): FileKind {
  const b = bytes;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)
    return "jpeg";
  if (
    b.length >= 8 &&
    b[0] === 0x89 &&
    b[1] === 0x50 &&
    b[2] === 0x4e &&
    b[3] === 0x47 &&
    b[4] === 0x0d &&
    b[5] === 0x0a &&
    b[6] === 0x1a &&
    b[7] === 0x0a
  )
    return "png";
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP")
    return "webp";
  if (b.length >= 6 && /^GIF8[79]a$/.test(ascii(b, 0, 6))) return "gif";
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return "bmp";
  // The PDF header may follow up to 1 KB of junk (spec allows readers to scan).
  if (pdfHeaderOffset(b) >= 0) return "pdf";
  return "unknown";
}

function ascii(b: Uint8Array, start: number, end: number) {
  let s = "";
  for (let i = start; i < end && i < b.length; i++)
    s += String.fromCharCode(b[i]);
  return s;
}

export function pdfHeaderOffset(b: Uint8Array): number {
  const limit = Math.min(b.length - 5, 1024);
  for (let i = 0; i <= limit; i++)
    if (
      b[i] === 0x25 &&
      b[i + 1] === 0x50 &&
      b[i + 2] === 0x44 &&
      b[i + 3] === 0x46 &&
      b[i + 4] === 0x2d
    )
      return i;
  return -1;
}

export const IMAGE_KINDS: readonly FileKind[] = [
  "jpeg",
  "png",
  "webp",
  "gif",
  "bmp",
];

export type Admission = { ok: true } | { ok: false; reason: string };

/** Checks one file against the size guards before it is read into memory. */
export function admitFile(
  name: string,
  size: number,
  openBytes: number,
  openFiles: number,
): Admission {
  if (size === 0) return { ok: false, reason: `${name} is empty.` };
  if (size > LIMITS.maxFileBytes)
    return {
      ok: false,
      reason: `${name} is ${formatBytes(size)}; the limit is ${formatBytes(LIMITS.maxFileBytes)} per file.`,
    };
  if (openFiles >= LIMITS.maxFiles)
    return {
      ok: false,
      reason: `Up to ${LIMITS.maxFiles} files can be open at once.`,
    };
  if (openBytes + size > LIMITS.maxTotalBytes)
    return {
      ok: false,
      reason: `Opening ${name} would pass the ${formatBytes(LIMITS.maxTotalBytes)} limit for all open files. Close some files first.`,
    };
  return { ok: true };
}
