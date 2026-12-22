import { readEpub } from "./books/epub";
import { chapters, unwrap, type Section } from "./books/text";

export const BOOK_FILES = ".txt,.md,.pdf,.epub";

const MAX_TEXT_BYTES = 16_000_000;
/** Pictures take up most of it. */
const MAX_BOOK_BYTES = 300_000_000;

/** Texts saved by Windows programs come in different encodings. */
export function decodeText(bytes: Uint8Array): string {
  const [a, b] = bytes;
  const encoding =
    a === 0xff && b === 0xfe
      ? "utf-16le"
      : a === 0xfe && b === 0xff
        ? "utf-16be"
        : "utf-8";
  let text: string;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder("windows-1252").decode(bytes);
  }
  return text.replace(/\r\n?/g, "\n");
}

/**
 * The chapters or pages of a file, at least one. What the file is called does
 * not matter. Rejects with a message for the user.
 */
export async function readBook(file: File): Promise<Section[]> {
  if (file.size > MAX_BOOK_BYTES) throw "This file is too large.";
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    throw "This file could not be read.";
  }
  const start = String.fromCharCode(...bytes.subarray(0, 1024));
  if (start.startsWith("PK\x03\x04")) return readEpub(bytes);
  if (start.includes("%PDF-")) {
    const { readPdf } = await import("./books/pdf");
    return readPdf(bytes);
  }
  if (bytes.length > MAX_TEXT_BYTES) throw "This file is too large.";
  const text = decodeText(bytes);
  if (text.includes("\0"))
    throw "This kind of file cannot be read. Choose a TXT, PDF or EPUB file.";
  return chapters(unwrap(text));
}
