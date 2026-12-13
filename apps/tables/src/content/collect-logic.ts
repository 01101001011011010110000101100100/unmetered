/** Pure merge logic for multi-page capture; no DOM access. */

export type CollectMode = "next" | "more" | "scroll";

export interface CollectOptions {
  mode: CollectMode;
  maxPages: number;
  /** Maximum time to wait for the table to change after an action. */
  waitMs: number;
  /** Pause between pages, to avoid hammering the site. */
  delayMs: number;
  dedupe: boolean;
}

export const DEFAULT_COLLECT_OPTIONS: CollectOptions = {
  mode: "next",
  maxPages: 20,
  waitMs: 10_000,
  delayMs: 1000,
  dedupe: false,
};

export const COLLECT_LIMITS = {
  maxPages: 1000,
  minWaitMs: 1000,
  maxWaitMs: 60_000,
  minDelayMs: 250,
  maxDelayMs: 30_000,
};

export function clampOptions(options: CollectOptions): CollectOptions {
  const clamp = (value: number, min: number, max: number, fallback: number) =>
    Number.isFinite(value)
      ? Math.min(max, Math.max(min, Math.round(value)))
      : fallback;
  return {
    mode: options.mode,
    dedupe: options.dedupe,
    maxPages: clamp(options.maxPages, 2, COLLECT_LIMITS.maxPages, 20),
    waitMs: clamp(
      options.waitMs,
      COLLECT_LIMITS.minWaitMs,
      COLLECT_LIMITS.maxWaitMs,
      10_000,
    ),
    delayMs: clamp(
      options.delayMs,
      COLLECT_LIMITS.minDelayMs,
      COLLECT_LIMITS.maxDelayMs,
      1000,
    ),
  };
}

export interface PageSnapshot {
  headers: string[];
  rows: string[][];
  rowIndexes?: number[];
}

export interface Collection {
  headers: string[];
  rows: string[][];
  pages: number;
  signatures: string[];
  previous: PageSnapshot;
  seenRows?: Set<string>;
  seenIndexes?: Set<number>;
}

export const rowKey = (row: string[]): string => row.join("\u0001");

/** Cheap, order-sensitive fingerprint of a page of rows. */
export function pageSignature(rows: string[][]): string {
  let hash = 2166136261;
  const mix = (text: string) => {
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  };
  mix(String(rows.length));
  for (const row of rows) mix(rowKey(row) + "\u0002");
  return `${rows.length}:${(hash >>> 0).toString(36)}`;
}

export function startCollection(
  first: PageSnapshot,
  dedupe: boolean,
): Collection {
  const collection: Collection = {
    headers: first.headers,
    rows: [],
    pages: 1,
    signatures: [pageSignature(first.rows)],
    previous: first,
  };
  if (dedupe) collection.seenRows = new Set();
  if (first.rowIndexes) collection.seenIndexes = new Set();
  addRows(collection, first.rows, first.rowIndexes);
  return collection;
}

function addRows(
  collection: Collection,
  rows: string[][],
  indexes?: number[],
): number {
  let added = 0;
  rows.forEach((row, i) => {
    const index = indexes?.[i];
    if (index !== undefined && collection.seenIndexes) {
      if (collection.seenIndexes.has(index)) return;
      collection.seenIndexes.add(index);
    }
    if (collection.seenRows) {
      const key = rowKey(row);
      if (collection.seenRows.has(key)) return;
      collection.seenRows.add(key);
    }
    collection.rows.push(row);
    added++;
  });
  return added;
}

export interface MergeResult {
  added: number;
  repeated: boolean;
  columnsChanged: boolean;
}

function sameHeaders(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

function startsWith(rows: string[][], prefix: string[][]): boolean {
  if (rows.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++)
    if (rowKey(rows[i]) !== rowKey(prefix[i])) return false;
  return true;
}

/**
 * Adds one page. "next" pages replace the table, so a repeated page means
 * the end; "more"/"scroll" pages grow or move a window over the data, so only
 * rows not present in the previous snapshot are added.
 */
export function mergePage(
  collection: Collection,
  page: PageSnapshot,
  mode: CollectMode,
): MergeResult {
  if (!sameHeaders(collection.headers, page.headers))
    return { added: 0, repeated: false, columnsChanged: true };
  const signature = pageSignature(page.rows);
  if (mode === "next") {
    if (collection.signatures.includes(signature))
      return { added: 0, repeated: true, columnsChanged: false };
    collection.signatures.push(signature);
    collection.pages++;
    collection.previous = page;
    // Pages replace each other, and many sites restart aria-rowindex on
    // every page, so row indexes are not used to drop rows here.
    return {
      added: addRows(collection, page.rows),
      repeated: false,
      columnsChanged: false,
    };
  }
  let rows: string[][];
  let indexes: number[] | undefined;
  if (page.rowIndexes && collection.seenIndexes) {
    rows = page.rows;
    indexes = page.rowIndexes;
  } else if (startsWith(page.rows, collection.previous.rows)) {
    rows = page.rows.slice(collection.previous.rows.length);
  } else {
    // A virtualized window moved: keep rows that were not visible before.
    const before = new Set(collection.previous.rows.map(rowKey));
    rows = page.rows.filter((row) => !before.has(rowKey(row)));
  }
  collection.previous = page;
  const added = addRows(collection, rows, indexes);
  if (added) {
    collection.pages++;
    collection.signatures.push(signature);
  }
  return { added, repeated: false, columnsChanged: false };
}

/** Guess the collection mode from a control's label. */
export function guessMode(label: string): CollectMode {
  return /\b(load|show|view|see)\s+more\b|\bmore\s+(results|rows|items)\b/i.test(
    label,
  )
    ? "more"
    : "next";
}
