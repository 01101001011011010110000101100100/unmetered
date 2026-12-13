import { PDFDocument } from "pdf-lib";
import { LIMITS } from "../core/limits";
import { sniff } from "../core/sniff";
import { PdfError } from "./errors";

export const PRODUCER = "Unmetered PDF";

/** Loads an untrusted PDF for editing. Encrypted files are refused because
 * pdf-lib cannot decrypt them and would write unreadable output. */
export async function openPdf(
  bytes: Uint8Array,
  options: { allowEmpty?: boolean } = {},
): Promise<PDFDocument> {
  if (bytes.length === 0) throw new PdfError("not-pdf", "The file is empty.");
  if (sniff(bytes) !== "pdf") throw new PdfError("not-pdf");
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, {
      updateMetadata: false,
      throwOnInvalidObject: false,
    });
  } catch (error) {
    if (error instanceof Error && /encrypt/i.test(error.message + error.name))
      throw new PdfError("encrypted");
    throw new PdfError("corrupt");
  }
  if (doc.isEncrypted) throw new PdfError("encrypted");
  let count: number;
  try {
    count = doc.getPageCount();
  } catch {
    throw new PdfError("corrupt");
  }
  if (count === 0 && !options.allowEmpty) throw new PdfError("empty");
  if (count > LIMITS.maxPages)
    throw new PdfError(
      "too-many-pages",
      `This PDF has ${count.toLocaleString("en-US")} pages; the limit is ${LIMITS.maxPages.toLocaleString("en-US")}.`,
    );
  return doc;
}

export async function newPdf(): Promise<PDFDocument> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setProducer(PRODUCER);
  doc.setCreator(PRODUCER);
  const now = new Date();
  doc.setCreationDate(now);
  doc.setModificationDate(now);
  return doc;
}
