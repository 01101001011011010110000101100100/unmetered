import { degrees, type PDFDocument } from "pdf-lib";
import { LIMITS } from "../core/limits";
import { normalizeRotation } from "../core/geometry";
import type { PageRange } from "../core/ranges";
import { rangesToIndexes } from "../core/ranges";
import { PdfError } from "./errors";
import { newPdf, openPdf } from "./load";
import { finalize } from "./sanitize";

export type Progress = (done: number, total: number, label?: string) => void;
const noop: Progress = () => undefined;

export interface SourcePdf {
  id: string;
  bytes: Uint8Array;
}

export interface PagePick {
  docId: string;
  /** 0-based. */
  index: number;
  /** Added clockwise rotation. */
  rotate?: number;
}

/**
 * Builds one PDF from pages of one or more sources, in the given order, with
 * extra rotation. Covers merge, reorder, rotate, delete, duplicate and
 * extract. Each source is parsed once; shared resources are copied once.
 */
export async function assemble(
  sources: SourcePdf[],
  picks: PagePick[],
  progress: Progress = noop,
): Promise<Uint8Array> {
  if (picks.length === 0)
    throw new PdfError("invalid-input", "There are no pages to save.");
  if (picks.length > LIMITS.maxPages) throw new PdfError("too-many-pages");
  const loaded = new Map<string, PDFDocument>();
  const needed = new Set(picks.map((pick) => pick.docId));
  let step = 0;
  const total = needed.size + picks.length;
  for (const source of sources) {
    if (!needed.has(source.id)) continue;
    progress(step++, total, "Reading files");
    loaded.set(source.id, await openPdf(source.bytes));
  }
  const out = await newPdf();
  // Copy every page a source contributes in one call so fonts and images
  // shared between pages are copied once.
  const pageObjects = new Map<
    string,
    Awaited<ReturnType<PDFDocument["copyPages"]>>
  >();
  for (const [id, doc] of loaded) {
    const count = doc.getPageCount();
    const indexes: number[] = [];
    for (const pick of picks)
      if (pick.docId === id) {
        if (
          !Number.isInteger(pick.index) ||
          pick.index < 0 ||
          pick.index >= count
        )
          throw new PdfError(
            "invalid-input",
            "A selected page no longer exists.",
          );
        indexes.push(pick.index);
      }
    pageObjects.set(id, await out.copyPages(doc, indexes));
  }
  for (const pick of picks) {
    if (!loaded.has(pick.docId))
      throw new PdfError("invalid-input", "A source file is no longer open.");
  }
  const cursor = new Map<string, number>();
  for (const pick of picks) {
    const at = cursor.get(pick.docId) ?? 0;
    cursor.set(pick.docId, at + 1);
    const page = pageObjects.get(pick.docId)![at];
    const base = page.getRotation().angle;
    page.setRotation(degrees(normalizeRotation(base + (pick.rotate ?? 0))));
    out.addPage(page);
    progress(step++, total, "Building pages");
  }
  const first = loaded.get(picks[0].docId);
  const title = first?.getTitle();
  if (title) out.setTitle(title);
  progress(total, total, "Saving");
  return finalize(out);
}

export interface Part {
  name: string;
  start: number;
  end: number;
  bytes: Uint8Array;
}

/** One PDF per range. Ranges are 1-based (as typed). */
export async function split(
  bytes: Uint8Array,
  ranges: PageRange[],
  progress: Progress = noop,
): Promise<Omit<Part, "name">[]> {
  const source = await openPdf(bytes);
  const count = source.getPageCount();
  const out: Omit<Part, "name">[] = [];
  for (let i = 0; i < ranges.length; i++) {
    progress(i, ranges.length, `Part ${i + 1} of ${ranges.length}`);
    const indexes = rangesToIndexes([ranges[i]]);
    if (indexes.some((index) => index < 0 || index >= count))
      throw new PdfError("invalid-input", "A range is outside the document.");
    const doc = await newPdf();
    const pages = await doc.copyPages(source, indexes);
    for (const page of pages) doc.addPage(page);
    const title = source.getTitle();
    if (title) doc.setTitle(title);
    out.push({
      start: ranges[i].start,
      end: ranges[i].end,
      bytes: await finalize(doc),
    });
  }
  progress(ranges.length, ranges.length);
  return out;
}
