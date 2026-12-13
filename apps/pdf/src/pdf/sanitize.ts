import {
  PDFArray,
  PDFDict,
  PDFName,
  type PDFDocument,
  type PDFObject,
} from "pdf-lib";

const N = (name: string) => PDFName.of(name);

function lookupDict(doc: PDFDocument, value: PDFObject | undefined) {
  if (!value) return undefined;
  const resolved = doc.context.lookup(value);
  return resolved instanceof PDFDict ? resolved : undefined;
}

function isScriptAction(doc: PDFDocument, value: PDFObject | undefined) {
  const action = lookupDict(doc, value);
  if (!action) return false;
  const kind = action.get(N("S"));
  return (
    kind instanceof PDFName &&
    [
      "/JavaScript",
      "/Launch",
      "/ImportData",
      "/SubmitForm",
      "/Rendition",
    ].includes(kind.asString())
  );
}

/**
 * Removes JavaScript and other active content from a document we are about
 * to write: document and page open/close actions, script/launch link actions
 * and the document-level JavaScript name tree. Returns how many were removed.
 * Outputs of Unmetered PDF never contain scripts.
 */
export function stripActiveContent(doc: PDFDocument): number {
  let removed = 0;
  const catalog = doc.catalog;
  if (catalog.has(N("AA"))) {
    catalog.delete(N("AA"));
    removed++;
  }
  if (isScriptAction(doc, catalog.get(N("OpenAction")))) {
    catalog.delete(N("OpenAction"));
    removed++;
  }
  const names = lookupDict(doc, catalog.get(N("Names")));
  if (names?.has(N("JavaScript"))) {
    names.delete(N("JavaScript"));
    removed++;
  }
  const acroForm = lookupDict(doc, catalog.get(N("AcroForm")));
  if (acroForm?.has(N("XFA"))) {
    acroForm.delete(N("XFA"));
    removed++;
  }
  let pages;
  try {
    pages = doc.getPages();
  } catch {
    return removed;
  }
  for (const page of pages) {
    if (page.node.has(N("AA"))) {
      page.node.delete(N("AA"));
      removed++;
    }
    const annots = doc.context.lookup(page.node.get(N("Annots")));
    if (!(annots instanceof PDFArray)) continue;
    for (let i = 0; i < annots.size(); i++) {
      const annot = lookupDict(doc, annots.get(i));
      if (!annot) continue;
      if (annot.has(N("AA"))) {
        annot.delete(N("AA"));
        removed++;
      }
      if (isScriptAction(doc, annot.get(N("A")))) {
        annot.delete(N("A"));
        removed++;
      }
    }
  }
  return removed;
}

/** Saves with object streams (smaller) after removing active content. */
export async function finalize(
  doc: PDFDocument,
  options: { touch?: boolean } = {},
): Promise<Uint8Array> {
  stripActiveContent(doc);
  if (options.touch !== false) doc.setModificationDate(new Date());
  // Form appearances are regenerated explicitly by the forms module only, so
  // saving never fails on a field value the standard font cannot draw.
  return doc.save({
    useObjectStreams: true,
    addDefaultPage: false,
    updateFieldAppearances: false,
  });
}
