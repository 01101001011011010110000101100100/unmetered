import type { ExtractedTable } from "./types";
import { cellText } from "./text";
import { isRendered, ownHidden, visuallyHidden } from "./visibility";
import { createYielder } from "./yield";

export type { ExtractedTable } from "./types";

/** Resource guard (not a product limit): expanded grid cells per table. */
export const MAX_CELLS = 5_000_000;
export const ARIA_TABLE_SELECTOR =
  '[role="table"],[role="grid"],[role="treegrid"]';
const ARIA_CELL_ROLES = /^(cell|gridcell|columnheader|rowheader)$/;

export class ExtractionLimitError extends Error {
  override name = "ExtractionLimitError";
  constructor() {
    super(
      `This table has more than ${MAX_CELLS.toLocaleString("en-US")} cells, the safety limit for extracting in the browser. Nothing was truncated; try a smaller table or a page with fewer rows.`,
    );
  }
}

interface SourceCell {
  element: Element;
  rowSpan: number;
  colSpan: number;
  /** 0-based explicit column (aria-colindex). */
  column?: number;
  header: boolean;
}

interface SourceRow {
  element: Element;
  group: Element;
  hidden: boolean;
  inHead: boolean;
  /** aria-rowindex when supplied. */
  index?: number;
  cells: () => SourceCell[];
}

export function isHtmlTable(element: Element): element is HTMLTableElement {
  return element.tagName === "TABLE";
}

/** Closest enclosing table-like container, HTML or ARIA. */
function owningTable(element: Element): Element | null {
  return element.parentElement?.closest(`table,${ARIA_TABLE_SELECTOR}`) ?? null;
}

/** Visible HTML tables and ARIA tables/grids, in document order. */
export function detectTables(document: Document): HTMLElement[] {
  const elements = Array.from(
    document.querySelectorAll<HTMLElement>(`table,${ARIA_TABLE_SELECTOR}`),
  );
  return elements.filter((element) => {
    if (!isHtmlTable(element)) {
      // A <table role="grid"> is handled as HTML; skip ARIA without rows.
      if (!element.querySelector('[role="row"]')) return false;
      if (!ariaRows(element).some((row) => row.cells().length > 0))
        return false;
    }
    return isRendered(element);
  });
}

function parseSpan(value: string | null, max: number, zeroAllowed: boolean) {
  if (value === null || !/^\s*\d+/.test(value)) return 1;
  const parsed = parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < 0) return 1;
  if (parsed === 0) return zeroAllowed ? 0 : 1;
  return Math.min(parsed, max);
}

function htmlRowElements(table: HTMLTableElement): HTMLTableRowElement[] {
  const native = (table as { rows?: HTMLCollectionOf<HTMLTableRowElement> })
    .rows;
  if (native && typeof native.length === "number") return Array.from(native);
  // DOM implementations without HTMLTableElement.rows.
  const own = Array.from(table.children).flatMap((child) =>
    child.tagName === "TR"
      ? [child as HTMLTableRowElement]
      : /^(THEAD|TBODY|TFOOT)$/.test(child.tagName)
        ? (Array.from(child.children).filter(
            (row) => row.tagName === "TR",
          ) as HTMLTableRowElement[])
        : [],
  );
  const group = (row: Element) => row.parentElement?.tagName ?? "";
  return [
    ...own.filter((row) => group(row) === "THEAD"),
    ...own.filter((row) => !["THEAD", "TFOOT"].includes(group(row))),
    ...own.filter((row) => group(row) === "TFOOT"),
  ];
}

function htmlRows(table: HTMLTableElement): SourceRow[] {
  return htmlRowElements(table).map((row) => {
    const group = row.parentElement ?? table;
    return {
      element: row,
      group,
      hidden: ownHidden(row) || (group !== table && ownHidden(group)),
      inHead: group.tagName === "THEAD",
      cells: () =>
        Array.from(row.children)
          .filter(
            (cell) =>
              (cell.tagName === "TH" || cell.tagName === "TD") &&
              !ownHidden(cell),
          )
          .map((cell) => ({
            element: cell,
            rowSpan: parseSpan(cell.getAttribute("rowspan"), 65534, true),
            colSpan: parseSpan(cell.getAttribute("colspan"), 1000, false),
            header:
              cell.tagName === "TH" && cell.getAttribute("scope") !== "row",
          })),
    };
  });
}

function ariaRows(container: Element): SourceRow[] {
  const rows = Array.from(container.querySelectorAll('[role="row"]')).filter(
    (row) => owningTable(row) === container,
  );
  return rows.map((row) => {
    const group = row.closest('[role="rowgroup"]');
    const rowGroup = group && container.contains(group) ? group : container;
    const index = Number(row.getAttribute("aria-rowindex"));
    return {
      element: row,
      group: rowGroup,
      hidden: ownHidden(row) || (rowGroup !== container && ownHidden(rowGroup)),
      inHead: false,
      index: Number.isInteger(index) && index > 0 ? index : undefined,
      cells: () =>
        Array.from(row.querySelectorAll("[role]"))
          .filter(
            (cell) =>
              ARIA_CELL_ROLES.test(cell.getAttribute("role") ?? "") &&
              cell.parentElement?.closest('[role="row"]') === row &&
              !ownHidden(cell),
          )
          .map((cell) => {
            const column = Number(cell.getAttribute("aria-colindex"));
            return {
              element: cell,
              rowSpan: parseSpan(
                cell.getAttribute("aria-rowspan"),
                65534,
                false,
              ),
              colSpan: parseSpan(
                cell.getAttribute("aria-colspan"),
                1000,
                false,
              ),
              column:
                Number.isInteger(column) && column > 0 ? column - 1 : undefined,
              header: cell.getAttribute("role") === "columnheader",
            };
          }),
    };
  });
}

export function sourceRows(element: Element): SourceRow[] {
  return isHtmlTable(element) ? htmlRows(element) : ariaRows(element);
}

/** Caption text when it is actually displayed (not hidden or sr-only). */
export function visibleCaption(element: Element): string {
  const caption = isHtmlTable(element)
    ? Array.from(element.children).find((child) => child.tagName === "CAPTION")
    : undefined;
  return caption && !visuallyHidden(caption) ? cellText(caption) : "";
}

export interface ExtractOptions {
  signal?: AbortSignal;
  /** Called with processed source rows and the total. */
  onProgress?: (done: number, total: number) => void;
}

/**
 * Extracts a rectangular grid. Spanned values are repeated in every covered
 * position; hidden rows and cells are excluded; nested tables are excluded
 * from their parent's cells and can be extracted separately.
 */
export async function extractTable(
  table: Element,
  options: ExtractOptions = {},
): Promise<ExtractedTable> {
  if (!table.ownerDocument.documentElement?.contains(table))
    throw new Error("Table must be attached to its document");
  const yielder = createYielder(options.signal);
  const rows = sourceRows(table);
  const total = rows.length;
  const grid: (string | undefined)[][] = [];
  const rowIndexes: (number | undefined)[] = [];
  let operations = 0;
  let lastTick = 0;
  let headerRows = 0;
  let visibleSeen = 0;
  let lastProgress = 0;
  for (let r = 0; r < total; r++) {
    if (await yielder.tick()) {
      if (r - lastProgress > 0) {
        options.onProgress?.(r, total);
        lastProgress = r;
      }
    }
    const row = rows[r];
    grid[r] ??= [];
    rowIndexes[r] = row.index;
    const cells = row.cells();
    if (
      !row.hidden &&
      visibleSeen === headerRows &&
      cells.length > 0 &&
      (row.inHead || cells.every((cell) => cell.header))
    )
      headerRows++;
    if (!row.hidden) visibleSeen++;
    let column = 0;
    const current = grid[r];
    for (const cell of cells) {
      if (cell.column !== undefined && cell.column >= column)
        column = cell.column;
      while (current[column] !== undefined) column++;
      const value = cellText(cell.element);
      let span = cell.rowSpan === 0 ? 1 : cell.rowSpan;
      if (cell.rowSpan === 0)
        while (r + span < total && rows[r + span].group === row.group) span++;
      for (
        let y = r;
        y < Math.min(total, r + span) && rows[y].group === row.group;
        y++
      ) {
        const target = (grid[y] ??= []);
        for (let x = column; x < column + cell.colSpan; x++) {
          if (++operations > MAX_CELLS) throw new ExtractionLimitError();
          if (target[x] === undefined) target[x] = value;
        }
        if (operations - lastTick >= 1024) {
          lastTick = operations;
          await yielder.tick();
        }
      }
      column += cell.colSpan;
    }
  }
  options.onProgress?.(total, total);
  yielder.check();
  const keep: number[] = [];
  for (let r = 0; r < total; r++) if (!rows[r].hidden) keep.push(r);
  let width = 0;
  for (const r of keep) width = Math.max(width, grid[r].length);
  if (keep.length * width > MAX_CELLS) throw new ExtractionLimitError();
  const normalized: string[][] = new Array(keep.length);
  for (let i = 0; i < keep.length; i++) {
    const source = grid[keep[i]];
    const output = new Array<string>(width);
    for (let x = 0; x < width; x++) output[x] = source[x] ?? "";
    normalized[i] = output;
    if ((i & 1023) === 0) await yielder.tick();
  }
  const headers = Array.from({ length: width }, (_, x) => {
    const parts: string[] = [];
    for (let r = 0; r < headerRows; r++) {
      const value = normalized[r][x];
      if (value && parts[parts.length - 1] !== value) parts.push(value);
    }
    return parts.join(" / ") || `Column ${x + 1}`;
  });
  const dataRows = normalized.slice(headerRows);
  const notes: string[] = [];
  if (!isHtmlTable(table)) {
    const declared = Number(table.getAttribute("aria-rowcount"));
    if (Number.isInteger(declared) && declared > keep.length)
      notes.push(
        `Only rendered rows are available: ${keep.length.toLocaleString("en-US")} of ${declared.toLocaleString("en-US")} rows reported by the page. Use multi-page capture with scrolling to collect more.`,
      );
  }
  const all = Array.from(
    table.ownerDocument.querySelectorAll(`table,${ARIA_TABLE_SELECTOR}`),
  );
  const result: ExtractedTable = {
    id: `table-${all.indexOf(table) + 1}`,
    caption: visibleCaption(table),
    headers,
    rows: dataRows,
    rowCount: dataRows.length,
    columnCount: width,
  };
  if (notes.length) result.notes = notes;
  const keptIndexes = keep.slice(headerRows).map((r) => rowIndexes[r]);
  if (keptIndexes.length && keptIndexes.every((index) => index !== undefined))
    result.rowIndexes = keptIndexes as number[];
  return result;
}
