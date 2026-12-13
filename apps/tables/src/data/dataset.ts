import type { TableData } from "../core/types";

/** A column references a stable cell slot (`key`) in every row. */
export interface Column {
  key: number;
  name: string;
  hidden: boolean;
}

export interface Row {
  id: number;
  cells: string[];
}

/** Immutable editing state; every transform returns a new Dataset. */
export interface Dataset {
  columns: Column[];
  rows: Row[];
  nextRowId: number;
}

/** Persisted form of an edited dataset. */
export interface WorkingState {
  columns: Column[];
  rows: string[][];
}

export function fromTable(table: TableData): Dataset {
  return {
    columns: table.headers.map((name, key) => ({ key, name, hidden: false })),
    rows: table.rows.map((cells, id) => ({ id, cells })),
    nextRowId: table.rows.length,
  };
}

export function fromWorking(working: WorkingState): Dataset {
  return {
    columns: working.columns.map((column) => ({ ...column })),
    rows: working.rows.map((cells, id) => ({ id, cells })),
    nextRowId: working.rows.length,
  };
}

export function toWorking(dataset: Dataset): WorkingState {
  return {
    columns: dataset.columns.map((column) => ({ ...column })),
    rows: dataset.rows.map((row) => row.cells),
  };
}

export function isWorkingState(value: unknown): value is WorkingState {
  if (!value || typeof value !== "object") return false;
  const { columns, rows } = value as Partial<WorkingState>;
  return (
    Array.isArray(columns) &&
    columns.every(
      (column) =>
        column &&
        Number.isInteger(column.key) &&
        column.key >= 0 &&
        typeof column.name === "string" &&
        typeof column.hidden === "boolean",
    ) &&
    Array.isArray(rows) &&
    rows.every(
      (row) =>
        Array.isArray(row) && row.every((cell) => typeof cell === "string"),
    )
  );
}

export function visibleColumns(dataset: Dataset): Column[] {
  return dataset.columns.filter((column) => !column.hidden);
}

/** Exported table for the given columns and rows, in the given order. */
export function toTable(
  dataset: Dataset,
  options: { columns?: Column[]; rows?: Row[] } = {},
): TableData {
  const columns = options.columns ?? visibleColumns(dataset);
  const rows = options.rows ?? dataset.rows;
  return {
    headers: columns.map((column) => column.name),
    rows: rows.map((row) =>
      columns.map((column) => row.cells[column.key] ?? ""),
    ),
  };
}

function rowIndexMap(dataset: Dataset): Map<number, number> {
  const map = new Map<number, number>();
  dataset.rows.forEach((row, index) => map.set(row.id, index));
  return map;
}

export interface CellEdit {
  rowId: number;
  key: number;
  value: string;
}

export function editCells(dataset: Dataset, edits: CellEdit[]): Dataset {
  if (!edits.length) return dataset;
  const index = rowIndexMap(dataset);
  const rows = dataset.rows.slice();
  const copied = new Set<number>();
  let changed = false;
  for (const edit of edits) {
    const at = index.get(edit.rowId);
    if (at === undefined) continue;
    if ((rows[at].cells[edit.key] ?? "") === edit.value) continue;
    if (!copied.has(at)) {
      rows[at] = { id: rows[at].id, cells: rows[at].cells.slice() };
      copied.add(at);
    }
    rows[at].cells[edit.key] = edit.value;
    changed = true;
  }
  return changed ? { ...dataset, rows } : dataset;
}

export function renameColumn(
  dataset: Dataset,
  key: number,
  name: string,
): Dataset {
  return {
    ...dataset,
    columns: dataset.columns.map((column) =>
      column.key === key ? { ...column, name } : column,
    ),
  };
}

export function setColumnsHidden(
  dataset: Dataset,
  keys: number[],
  hidden: boolean,
): Dataset {
  const set = new Set(keys);
  return {
    ...dataset,
    columns: dataset.columns.map((column) =>
      set.has(column.key) ? { ...column, hidden } : column,
    ),
  };
}

/** Removes columns from the dataset; cell data stays in row slots unused. */
export function removeColumns(dataset: Dataset, keys: number[]): Dataset {
  const set = new Set(keys);
  return {
    ...dataset,
    columns: dataset.columns.filter((column) => !set.has(column.key)),
  };
}

export function moveColumn(
  dataset: Dataset,
  key: number,
  toIndex: number,
): Dataset {
  const from = dataset.columns.findIndex((column) => column.key === key);
  if (from < 0) return dataset;
  const target = Math.max(0, Math.min(dataset.columns.length - 1, toIndex));
  if (target === from) return dataset;
  const columns = dataset.columns.slice();
  const [column] = columns.splice(from, 1);
  columns.splice(target, 0, column);
  return { ...dataset, columns };
}

export function deleteRows(dataset: Dataset, ids: Iterable<number>): Dataset {
  const set = new Set(ids);
  if (!set.size) return dataset;
  return { ...dataset, rows: dataset.rows.filter((row) => !set.has(row.id)) };
}

/** Applies a permanent row order (e.g. the current sort). */
export function reorderRows(dataset: Dataset, order: Row[]): Dataset {
  return { ...dataset, rows: order };
}

function rowKey(row: Row, keys: number[]): string {
  // \u0001 cannot be confused with ordinary cell text boundaries.
  return keys.map((key) => row.cells[key] ?? "").join("\u0001");
}

/** Keeps the first occurrence of each row, compared on the given columns. */
export function removeDuplicates(
  dataset: Dataset,
  keys: number[] = visibleColumns(dataset).map((column) => column.key),
): { dataset: Dataset; removed: number } {
  const seen = new Set<string>();
  const rows = dataset.rows.filter((row) => {
    const key = rowKey(row, keys);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const removed = dataset.rows.length - rows.length;
  return { dataset: removed ? { ...dataset, rows } : dataset, removed };
}

function mapCells(
  dataset: Dataset,
  keys: number[],
  transform: (value: string) => string,
): { dataset: Dataset; changed: number } {
  let changed = 0;
  const rows = dataset.rows.map((row) => {
    let copy: string[] | undefined;
    for (const key of keys) {
      const value = row.cells[key] ?? "";
      const next = transform(value);
      if (next !== value) {
        copy ??= row.cells.slice();
        copy[key] = next;
        changed++;
      }
    }
    return copy ? { id: row.id, cells: copy } : row;
  });
  return { dataset: changed ? { ...dataset, rows } : dataset, changed };
}

export function trimWhitespace(
  dataset: Dataset,
  keys: number[] = dataset.columns.map((column) => column.key),
): { dataset: Dataset; changed: number } {
  return mapCells(dataset, keys, (value) =>
    value
      .replace(/[^\S\n]+/g, " ")
      .replace(/ *\n */g, "\n")
      .trim(),
  );
}

export function removeEmptyRows(
  dataset: Dataset,
  keys: number[] = visibleColumns(dataset).map((column) => column.key),
): { dataset: Dataset; removed: number } {
  const rows = dataset.rows.filter((row) =>
    keys.some((key) => (row.cells[key] ?? "").trim() !== ""),
  );
  const removed = dataset.rows.length - rows.length;
  return { dataset: removed ? { ...dataset, rows } : dataset, removed };
}

export function removeEmptyColumns(dataset: Dataset): {
  dataset: Dataset;
  removed: number;
} {
  const empty = dataset.columns
    .filter((column) =>
      dataset.rows.every((row) => (row.cells[column.key] ?? "").trim() === ""),
    )
    .map((column) => column.key);
  return {
    dataset: empty.length ? removeColumns(dataset, empty) : dataset,
    removed: empty.length,
  };
}

export interface FindReplaceOptions {
  find: string;
  replace: string;
  matchCase: boolean;
  wholeCell: boolean;
  keys: number[];
  /** Restrict to these row ids (e.g. filtered rows); all rows if omitted. */
  rowIds?: Set<number>;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Plain-text find and replace; returns the number of cells changed. */
export function findReplace(
  dataset: Dataset,
  options: FindReplaceOptions,
): { dataset: Dataset; changed: number } {
  if (!options.find) return { dataset, changed: 0 };
  const flags = options.matchCase ? "g" : "gi";
  const pattern = new RegExp(
    options.wholeCell
      ? `^${escapeRegExp(options.find)}$`
      : escapeRegExp(options.find),
    flags,
  );
  const replacement = options.replace.replace(/\$/g, "$$$$");
  if (!options.rowIds)
    return mapCells(dataset, options.keys, (value) =>
      value.replace(pattern, replacement),
    );
  let changed = 0;
  const rows = dataset.rows.map((row) => {
    if (!options.rowIds?.has(row.id)) return row;
    let copy: string[] | undefined;
    for (const key of options.keys) {
      const value = row.cells[key] ?? "";
      const next = value.replace(pattern, replacement);
      if (next !== value) {
        copy ??= row.cells.slice();
        copy[key] = next;
        changed++;
      }
    }
    return copy ? { id: row.id, cells: copy } : row;
  });
  return { dataset: changed ? { ...dataset, rows } : dataset, changed };
}
