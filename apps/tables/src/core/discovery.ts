import type { CandidateKind, CandidateMeta } from "./types";
import { cellText, shortText } from "./text";
import {
  ARIA_TABLE_SELECTOR,
  detectTables,
  isHtmlTable,
  sourceRows,
  visibleCaption,
} from "./extraction";
import { isRendered } from "./visibility";

const SAMPLE_ROWS = 3;
const SAMPLE_COLUMNS = 8;
const SAMPLE_CHARS = 60;
const HEADER_CHARS = 40;
const NAME_CHARS = 80;
const COLUMN_PROBE_ROWS = 50;
const LAYOUT_HINT =
  /(^|[\s_-])(navbox|navigation|nav|menu|sidebar|footer|layout|toc|breadcrumb)([\s_-]|$)/i;

function headingText(element: Element): string {
  const heading =
    /^H[1-6]$/.test(element.tagName) ||
    element.getAttribute("role") === "heading"
      ? element
      : element.querySelector(
          'h1,h2,h3,h4,h5,h6,[role="heading"]',
        ); /* first heading inside a heading wrapper */
  if (!heading || !isRendered(heading)) return "";
  return shortText(cellText(heading), NAME_CHARS);
}

/** Nearest preceding heading within a small, bounded neighbourhood. */
function precedingHeading(table: Element): string {
  let node: Element | null = table;
  for (let level = 0; node && level < 4; level++) {
    let sibling = node.previousElementSibling;
    for (let step = 0; sibling && step < 6; step++) {
      if (sibling.matches(`table,${ARIA_TABLE_SELECTOR}`)) return "";
      const text = headingText(sibling);
      if (text) return text;
      sibling = sibling.previousElementSibling;
    }
    node = node.parentElement;
    if (node?.tagName === "BODY") break;
  }
  return "";
}

function labelledBy(element: Element): string {
  const ids = element.getAttribute("aria-labelledby");
  if (!ids) return "";
  return ids
    .split(/\s+/)
    .map((id) => element.ownerDocument.getElementById(id))
    .filter((label): label is HTMLElement => !!label)
    .map((label) => cellText(label))
    .join(" ")
    .trim();
}

function hiddenCaption(element: Element): string {
  if (!isHtmlTable(element)) return "";
  const caption = Array.from(element.children).find(
    (child) => child.tagName === "CAPTION",
  );
  // Screen-reader-only captions are a reasonable last resort; captions that
  // are not rendered at all (display:none, hidden) are never used.
  return caption && isRendered(caption) ? cellText(caption) : "";
}

export interface Discovered {
  element: HTMLElement;
  meta: Omit<CandidateMeta, "id" | "number">;
}

/** Bounded metadata for one table; does not extract every cell. */
export function describeTable(element: HTMLElement): Discovered["meta"] {
  const rows = sourceRows(element);
  let headerRows = 0;
  let width = 0;
  const headerCells: string[] = [];
  const sample: string[][] = [];
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const probe = r < COLUMN_PROBE_ROWS;
    const needSample = sample.length < SAMPLE_ROWS;
    if (!probe && !needSample) break;
    const cells = row.cells();
    if (probe)
      width = Math.max(
        width,
        cells.reduce(
          (sum, cell) => Math.max(sum + cell.colSpan, (cell.column ?? 0) + 1),
          0,
        ),
      );
    if (row.hidden || cells.length === 0) continue;
    const isHeader =
      headerRows === r && (row.inHead || cells.every((cell) => cell.header));
    if (isHeader) {
      headerRows++;
      if (!headerCells.length)
        for (const cell of cells.slice(0, SAMPLE_COLUMNS))
          headerCells.push(shortText(cellText(cell.element), HEADER_CHARS));
      continue;
    }
    if (needSample)
      sample.push(
        cells
          .slice(0, SAMPLE_COLUMNS)
          .map((cell) => shortText(cellText(cell.element), SAMPLE_CHARS)),
      );
  }
  const dataRows = Math.max(0, rows.length - headerRows);
  const caption = shortText(visibleCaption(element), NAME_CHARS);
  const aria = shortText(
    element.getAttribute("aria-label") || labelledBy(element),
    NAME_CHARS,
  );
  const named = headerCells.filter(Boolean);
  const name =
    caption ||
    aria ||
    precedingHeading(element) ||
    shortText(hiddenCaption(element), NAME_CHARS) ||
    (named.length ? shortText(named.slice(0, 3).join(" · "), NAME_CHARS) : "");
  let kind: CandidateKind = "data";
  let reason: string | undefined;
  const role = element.getAttribute("role");
  const hints = `${element.id} ${element.getAttribute("class") ?? ""}`;
  if (role === "presentation" || role === "none") {
    kind = "layout";
    reason = "Marked as presentation";
  } else if (
    Array.from(element.querySelectorAll("table")).some((nested) =>
      isRendered(nested),
    )
  ) {
    kind = "layout";
    reason = "Contains other tables";
  } else if (LAYOUT_HINT.test(hints)) {
    kind = "layout";
    reason = "Looks like navigation";
  } else if (dataRows === 0) {
    kind = "header-only";
    reason = "No data rows";
  } else if (dataRows * width <= 1) {
    kind = "layout";
    reason = "Single cell";
  }
  const meta: Discovered["meta"] = {
    name,
    source: isHtmlTable(element) ? "html" : "aria",
    rows: dataRows,
    columns: width,
    headers: headerCells,
    sample,
    kind,
  };
  if (reason) meta.reason = reason;
  if (!isHtmlTable(element)) {
    const total = Number(element.getAttribute("aria-rowcount"));
    if (Number.isInteger(total) && total > rows.length)
      meta.virtualized = { rendered: rows.length, total };
  }
  return meta;
}

export function discoverTables(document: Document): Discovered[] {
  return detectTables(document).map((element) => ({
    element,
    meta: describeTable(element),
  }));
}

/** Data tables first (document order), then layout and header-only tables. */
export function sortCandidates<
  T extends { kind: CandidateKind; number: number },
>(candidates: T[]): T[] {
  const rank = (kind: CandidateKind) => (kind === "data" ? 0 : 1);
  return [...candidates].sort(
    (a, b) => rank(a.kind) - rank(b.kind) || a.number - b.number,
  );
}
