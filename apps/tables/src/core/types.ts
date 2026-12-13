/** Plain, serializable table data. Every row has `headers.length` cells. */
export interface TableData {
  headers: string[];
  rows: string[][];
}

export interface ExtractedTable extends TableData {
  /** Page-local identifier; not stable across page reloads. */
  id: string;
  caption: string;
  rowCount: number;
  columnCount: number;
  /** Human-readable extraction notes, e.g. virtualized rows. */
  notes?: string[];
  /** aria-rowindex of each data row, when every row declares one. */
  rowIndexes?: number[];
}

export type CandidateKind = "data" | "layout" | "header-only";

/** Bounded discovery metadata. Never contains the full table. */
export interface CandidateMeta {
  id: string;
  /** 1-based number shared by the popup list and page outlines. */
  number: number;
  name: string;
  source: "html" | "aria";
  /** Estimated data rows (header rows excluded, hidden rows included). */
  rows: number;
  columns: number;
  headers: string[];
  sample: string[][];
  kind: CandidateKind;
  reason?: string;
  /** Present when an ARIA grid reports more rows than are rendered. */
  virtualized?: { rendered: number; total: number };
}

export interface PageInfo {
  title: string;
  url: string;
}
