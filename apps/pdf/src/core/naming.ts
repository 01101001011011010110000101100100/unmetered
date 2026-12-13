const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** File name without extension, cleaned for use in a download name. */
export function baseName(name: string): string {
  const leaf = name.split(/[\\/]/).pop() ?? "";
  const dot = leaf.lastIndexOf(".");
  return sanitizeFileName(dot > 0 ? leaf.slice(0, dot) : leaf) || "document";
}

/** Removes characters Windows, macOS and Chrome downloads reject. */
export function sanitizeFileName(name: string): string {
  let out = name
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, "");
  if (RESERVED.test(out)) out = `${out}_`;
  if (out.length > 120) out = out.slice(0, 120).trim();
  return out;
}

export function outputName(source: string, suffix: string, ext: string) {
  const stem = baseName(source);
  const clean = sanitizeFileName(suffix);
  return `${stem}${clean ? `-${clean}` : ""}.${ext}`;
}

/** "report-pages-1-3.pdf" for split parts. */
export function partName(source: string, start: number, end: number) {
  return outputName(
    source,
    start === end ? `page-${start}` : `pages-${start}-${end}`,
    "pdf",
  );
}

/** "report-page-007.png" with zero padding so files sort correctly. */
export function pageImageName(
  source: string,
  page: number,
  total: number,
  ext: string,
) {
  const width = String(total).length;
  return outputName(source, `page-${String(page).padStart(width, "0")}`, ext);
}
