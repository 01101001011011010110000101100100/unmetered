import type { Column, Dataset, Row } from "./dataset";

export type SortDirection = "asc" | "desc";

export interface ViewState {
  search: string;
  /** Column key → case-insensitive "contains" filter. */
  filters: Record<number, string>;
  sort: { key: number; direction: SortDirection } | null;
}

export const EMPTY_VIEW: ViewState = { search: "", filters: {}, sort: null };

const NUMERIC = /^[-+]?(\d[\d,]*)?(\.\d+)?([eE][-+]?\d+)?%?$/;

function parseNumber(value: string): number | null {
  const text = value.trim().replace(/^[$€£¥]/, "");
  if (!text || !NUMERIC.test(text) || !/\d/.test(text)) return null;
  const number = Number(text.replace(/,/g, "").replace(/%$/, ""));
  return Number.isFinite(number) ? number : null;
}

const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

/** Sorted copy of rows; numeric when every non-empty value is a number. */
export function sortRows(
  rows: Row[],
  key: number,
  direction: SortDirection,
): Row[] {
  const values = rows.map((row) => row.cells[key] ?? "");
  const numbers = values.map(parseNumber);
  const numeric = values.every(
    (value, i) => value.trim() === "" || numbers[i] !== null,
  );
  const order = rows.map((_, i) => i);
  const sign = direction === "asc" ? 1 : -1;
  order.sort((a, b) => {
    const va = values[a];
    const vb = values[b];
    // Empty values always sort last.
    if (!va.trim() || !vb.trim()) return va.trim() ? -1 : vb.trim() ? 1 : a - b;
    const result = numeric
      ? (numbers[a] as number) - (numbers[b] as number)
      : collator.compare(va, vb);
    return result ? result * sign : a - b;
  });
  return order.map((i) => rows[i]);
}

/** Rows matching the search and column filters, in display order. */
export function computeView(
  dataset: Dataset,
  view: ViewState,
  columns: Column[] = dataset.columns.filter((column) => !column.hidden),
): Row[] {
  const search = view.search.trim().toLocaleLowerCase();
  const filters = Object.entries(view.filters)
    .map(
      ([key, value]) =>
        [Number(key), value.trim().toLocaleLowerCase()] as const,
    )
    .filter(([, value]) => value);
  const keys = columns.map((column) => column.key);
  let rows = dataset.rows;
  if (search || filters.length) {
    rows = rows.filter((row) => {
      for (const [key, value] of filters)
        if (!(row.cells[key] ?? "").toLocaleLowerCase().includes(value))
          return false;
      if (!search) return true;
      for (const key of keys)
        if ((row.cells[key] ?? "").toLocaleLowerCase().includes(search))
          return true;
      return false;
    });
  }
  if (view.sort && dataset.columns.some((c) => c.key === view.sort?.key))
    rows = sortRows(rows, view.sort.key, view.sort.direction);
  return rows;
}

export function isFiltered(view: ViewState): boolean {
  return (
    view.search.trim() !== "" ||
    Object.values(view.filters).some((value) => value.trim() !== "")
  );
}
