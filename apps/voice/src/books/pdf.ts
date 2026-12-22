/** Loaded only when the user opens a PDF. */
// The normal build needs JavaScript features that WebView2 may not have yet.
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type {
  PDFDocumentProxy,
  TextItem,
} from "pdfjs-dist/types/src/display/api";
import { sectionsOf, type Line, type Mark } from "./lines";
import type { Section } from "./text";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** Rejects with a message for the user. */
export async function readPdf(
  data: Uint8Array<ArrayBuffer>,
): Promise<Section[]> {
  const task = pdfjs.getDocument({
    data,
    // Needed for many Chinese, Japanese and Korean files.
    cMapUrl: new URL("/cmaps/", location.href).href,
    cMapPacked: true,
    enableXfa: false,
    verbosity: 0,
  });
  let lines: Line[];
  let marks: Mark[];
  try {
    const pdf = await task.promise;
    lines = await allLines(pdf);
    marks = await chapterMarks(pdf).catch(() => []);
  } catch (e) {
    throw e instanceof Error && e.name === "PasswordException"
      ? "This PDF is protected by a password. Save a copy without it and open that."
      : "This PDF is damaged and could not be read.";
  } finally {
    void task.destroy();
  }
  const sections = sectionsOf(lines, marks).filter((s) => s.text);
  if (!sections.length)
    throw "This PDF has no text, only pictures. Scanned pages cannot be read.";
  return sections;
}

async function allLines(pdf: PDFDocumentProxy): Promise<Line[]> {
  const lines: Line[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const { items } = await page.getTextContent();
    let line: Line | undefined;
    for (const item of items) {
      if (!("str" in item)) continue;
      const { str, width, hasEOL, transform } = item as TextItem;
      const [a = 0, b = 0, , , x = 0, y = 0] = transform as number[];
      const size = Math.hypot(a, b) || 1;
      // Text at an angle, such as a watermark or a note in the margin.
      if (Math.abs(b) > Math.abs(a) * 0.1) continue;
      if (line && Math.abs(line.y - y) > line.size * 0.6) line = undefined;
      if (str.trim()) {
        if (!line) {
          line = { text: "", page: n - 1, left: x, right: x, y, size };
          lines.push(line);
        }
        const apart = line.text && x - line.right > size * 0.2;
        line.text += apart && !/\s$/.test(line.text) ? ` ${str}` : str;
        line.right = Math.max(line.right, x + width);
      } else if (str && line) line.text += " ";
      if (hasEOL) line = undefined;
    }
    page.cleanup();
  }
  for (const line of lines)
    line.text = line.text
      // The dots between a title and its page.
      .replace(/\s*(?:\.\s?){4,}\s*/g, ", ")
      .replace(/\s+/g, " ")
      .trim();
  return lines;
}

/** From the list of chapters that some files have. */
async function chapterMarks(pdf: PDFDocumentProxy): Promise<Mark[]> {
  const marks: Mark[] = [];
  for (const { title, dest } of (await pdf.getOutline()) ?? []) {
    const place =
      typeof dest === "string" ? await pdf.getDestination(dest) : dest;
    const [ref, kind, ...at] = (place ?? []) as unknown[];
    if (!ref) continue;
    const page =
      typeof ref === "number"
        ? ref
        : await pdf.getPageIndex(ref as Parameters<typeof pdf.getPageIndex>[0]);
    const name = (kind as { name?: string } | undefined)?.name;
    const y = name === "XYZ" ? at[1] : name === "FitH" ? at[0] : null;
    marks.push({
      title: title.trim() || `Page ${page + 1}`,
      page,
      y: typeof y === "number" ? y : Infinity,
    });
  }
  return marks;
}
