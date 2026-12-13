import { PDFName } from "pdf-lib";
import { openPdf } from "./load";
import { finalize } from "./sanitize";

export interface Metadata {
  title: string;
  author: string;
  subject: string;
  keywords: string;
  creator: string;
  producer: string;
}

export interface DocumentInfo extends Metadata {
  pageCount: number;
  created?: string;
  modified?: string;
  hasXmp: boolean;
}

const safe = <T>(read: () => T, fallback: T): T => {
  try {
    return read() ?? fallback;
  } catch {
    return fallback;
  }
};

export async function readInfo(bytes: Uint8Array): Promise<DocumentInfo> {
  const doc = await openPdf(bytes);
  const date = (read: () => Date | undefined) => {
    const value = safe(read, undefined);
    return value && !Number.isNaN(value.getTime())
      ? value.toISOString()
      : undefined;
  };
  return {
    title: safe(() => doc.getTitle(), "") ?? "",
    author: safe(() => doc.getAuthor(), "") ?? "",
    subject: safe(() => doc.getSubject(), "") ?? "",
    keywords: safe(() => doc.getKeywords(), "") ?? "",
    creator: safe(() => doc.getCreator(), "") ?? "",
    producer: safe(() => doc.getProducer(), "") ?? "",
    pageCount: doc.getPageCount(),
    created: date(() => doc.getCreationDate()),
    modified: date(() => doc.getModificationDate()),
    hasXmp: doc.catalog.has(PDFName.of("Metadata")),
  };
}

const LIMIT = 2000;
const clip = (value: string) => value.slice(0, LIMIT);

/**
 * Writes the document information dictionary. The XMP copy is removed so
 * every reader shows the new values; `clearAll` removes everything.
 */
export async function writeMetadata(
  bytes: Uint8Array,
  meta: Metadata,
  options: { clearAll: boolean },
): Promise<Uint8Array> {
  const doc = await openPdf(bytes);
  doc.catalog.delete(PDFName.of("Metadata"));
  const infoRef = doc.context.trailerInfo.Info;
  if (options.clearAll) {
    if (infoRef) doc.context.delete(infoRef as never);
    doc.context.trailerInfo.Info = undefined;
    return finalize(doc, { touch: false });
  }
  doc.setTitle(clip(meta.title));
  doc.setAuthor(clip(meta.author));
  doc.setSubject(clip(meta.subject));
  doc.setKeywords(
    clip(meta.keywords)
      .split(/[,;]/)
      .map((k) => k.trim())
      .filter(Boolean),
  );
  doc.setCreator(clip(meta.creator));
  doc.setProducer(clip(meta.producer));
  return finalize(doc);
}
