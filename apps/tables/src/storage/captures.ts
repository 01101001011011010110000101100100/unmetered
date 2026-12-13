import type { TableData } from "../core/types";
import { isWorkingState, type WorkingState } from "../data/dataset";
import {
  DATA_STORE,
  KV_STORE,
  META_STORE,
  StorageQuotaError,
  isQuotaError,
  openDatabase,
  requestResult,
  transactionDone,
} from "./db";

export interface CaptureSource {
  url: string;
  title: string;
}

export interface CaptureMeta {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  source: CaptureSource;
  rowCount: number;
  columnCount: number;
  /** Pages collected by multi-page capture (1 for a single capture). */
  pages: number;
  edited: boolean;
  /** Approximate stored size in bytes (UTF-16 text estimate). */
  bytes: number;
  notes?: string[];
}

export interface CaptureRecord {
  id: string;
  original: TableData;
  working?: WorkingState;
}

export interface NewCapture {
  name: string;
  table: TableData;
  source: CaptureSource;
  pages?: number;
  notes?: string[];
}

const CHANNEL = "unmetered-captures";
export const MAX_NAME = 120;

export type CaptureEvent =
  | { type: "saved"; id: string }
  | { type: "updated"; id: string }
  | { type: "deleted"; id: string }
  | { type: "cleared" };

function broadcast(event: CaptureEvent): void {
  if (typeof BroadcastChannel !== "function") return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(event);
  channel.close();
}

/** Notifies when captures change in any extension context. */
export function subscribeCaptures(
  listener: (event: CaptureEvent) => void,
): () => void {
  if (typeof BroadcastChannel !== "function") return () => undefined;
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event: MessageEvent<CaptureEvent>) => {
    if (event.data && typeof event.data === "object" && "type" in event.data)
      listener(event.data);
  };
  return () => channel.close();
}

export function estimateBytes(table: TableData): number {
  let chars = 0;
  for (const header of table.headers) chars += header.length + 4;
  for (const row of table.rows)
    for (const cell of row) chars += cell.length + 4;
  return chars * 2;
}

export function cleanName(name: string): string {
  return (
    name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME) || "Untitled table"
  );
}

export function isTableData(value: unknown): value is TableData {
  if (!value || typeof value !== "object") return false;
  const { headers, rows } = value as Partial<TableData>;
  return (
    Array.isArray(headers) &&
    headers.every((header) => typeof header === "string") &&
    Array.isArray(rows) &&
    rows.every(
      (row) =>
        Array.isArray(row) &&
        row.length === headers.length &&
        row.every((cell) => typeof cell === "string"),
    )
  );
}

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

async function write<T>(
  stores: string[],
  work: (transaction: IDBTransaction) => T,
  bytes?: number,
): Promise<T> {
  const db = await openDatabase();
  try {
    const transaction = db.transaction(stores, "readwrite");
    const result = work(transaction);
    await transactionDone(transaction);
    return result;
  } catch (error) {
    if (isQuotaError(error)) throw new StorageQuotaError(bytes);
    throw error;
  }
}

export async function saveCapture(input: NewCapture): Promise<CaptureMeta> {
  if (!isTableData(input.table))
    throw new Error("The table data is malformed and was not saved.");
  const now = Date.now();
  const bytes = estimateBytes(input.table);
  const meta: CaptureMeta = {
    id: newId(),
    name: cleanName(input.name),
    createdAt: now,
    updatedAt: now,
    source: {
      url: String(input.source.url ?? "").slice(0, 2048),
      title: String(input.source.title ?? "").slice(0, 300),
    },
    rowCount: input.table.rows.length,
    columnCount: input.table.headers.length,
    pages: Math.max(1, Math.floor(input.pages ?? 1)),
    edited: false,
    bytes,
  };
  if (input.notes?.length) meta.notes = input.notes.slice(0, 10);
  await write(
    [META_STORE, DATA_STORE],
    (transaction) => {
      transaction.objectStore(META_STORE).add(meta);
      transaction
        .objectStore(DATA_STORE)
        .add({ id: meta.id, original: input.table } satisfies CaptureRecord);
    },
    bytes,
  );
  broadcast({ type: "saved", id: meta.id });
  return meta;
}

export async function listCaptures(): Promise<CaptureMeta[]> {
  const db = await openDatabase();
  const transaction = db.transaction(META_STORE, "readonly");
  const all = await requestResult(
    transaction.objectStore(META_STORE).getAll() as IDBRequest<CaptureMeta[]>,
  );
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export async function getCapture(
  id: string,
): Promise<{ meta: CaptureMeta; record: CaptureRecord } | undefined> {
  const db = await openDatabase();
  const transaction = db.transaction([META_STORE, DATA_STORE], "readonly");
  const [meta, record] = await Promise.all([
    requestResult(
      transaction.objectStore(META_STORE).get(id) as IDBRequest<
        CaptureMeta | undefined
      >,
    ),
    requestResult(
      transaction.objectStore(DATA_STORE).get(id) as IDBRequest<
        CaptureRecord | undefined
      >,
    ),
  ]);
  if (!meta || !record || !isTableData(record.original)) return undefined;
  if (record.working && !isWorkingState(record.working)) delete record.working;
  return { meta, record };
}

async function updateMeta(
  id: string,
  change: (meta: CaptureMeta) => CaptureMeta,
): Promise<CaptureMeta> {
  let updated: CaptureMeta | undefined;
  await write([META_STORE, DATA_STORE], (transaction) => {
    const store = transaction.objectStore(META_STORE);
    const request = store.get(id) as IDBRequest<CaptureMeta | undefined>;
    request.onsuccess = () => {
      if (!request.result) {
        transaction.abort();
        return;
      }
      updated = change(request.result);
      store.put(updated);
    };
  }).catch((error) => {
    if (!updated) throw new Error("This saved table no longer exists.");
    throw error;
  });
  if (!updated) throw new Error("This saved table no longer exists.");
  broadcast({ type: "updated", id });
  return updated;
}

export function renameCapture(id: string, name: string): Promise<CaptureMeta> {
  return updateMeta(id, (meta) => ({
    ...meta,
    name: cleanName(name),
    updatedAt: Date.now(),
  }));
}

/** Persists edits (or clears them with `null` to restore the original). */
export async function saveWorking(
  id: string,
  working: WorkingState | null,
): Promise<CaptureMeta> {
  const bytes = working
    ? estimateBytes({
        headers: working.columns.map((c) => c.name),
        rows: working.rows,
      })
    : undefined;
  let updated: CaptureMeta | undefined;
  await write(
    [META_STORE, DATA_STORE],
    (transaction) => {
      const metaStore = transaction.objectStore(META_STORE);
      const dataStore = transaction.objectStore(DATA_STORE);
      const metaRequest = metaStore.get(id) as IDBRequest<
        CaptureMeta | undefined
      >;
      const dataRequest = dataStore.get(id) as IDBRequest<
        CaptureRecord | undefined
      >;
      // Requests in one transaction complete in order.
      dataRequest.onsuccess = () => {
        const meta = metaRequest.result;
        const record = dataRequest.result;
        if (!meta || !record) {
          transaction.abort();
          return;
        }
        if (working) record.working = working;
        else delete record.working;
        updated = {
          ...meta,
          edited: working !== null,
          updatedAt: Date.now(),
          rowCount: working ? working.rows.length : record.original.rows.length,
          columnCount: working
            ? working.columns.filter((column) => !column.hidden).length
            : record.original.headers.length,
          bytes: estimateBytes(record.original) + (bytes ?? 0),
        };
        metaStore.put(updated);
        dataStore.put(record);
      };
    },
    bytes,
  ).catch((error) => {
    if (!updated) throw new Error("This saved table no longer exists.");
    throw error;
  });
  if (!updated) throw new Error("This saved table no longer exists.");
  broadcast({ type: "updated", id });
  return updated;
}

export async function deleteCapture(id: string): Promise<void> {
  await write([META_STORE, DATA_STORE], (transaction) => {
    transaction.objectStore(META_STORE).delete(id);
    transaction.objectStore(DATA_STORE).delete(id);
  });
  broadcast({ type: "deleted", id });
}

export async function clearCaptures(): Promise<void> {
  await write([META_STORE, DATA_STORE], (transaction) => {
    transaction.objectStore(META_STORE).clear();
    transaction.objectStore(DATA_STORE).clear();
  });
  broadcast({ type: "cleared" });
}

export async function storageEstimate(): Promise<{
  usage: number;
  quota: number;
} | null> {
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (!estimate || typeof estimate.usage !== "number") return null;
    return { usage: estimate.usage, quota: estimate.quota ?? 0 };
  } catch {
    return null;
  }
}

interface LegacyStore {
  get(keys: string[]): Promise<Record<string, unknown>>;
  remove(keys: string[]): Promise<void>;
}

const LEGACY_MARKER = "legacy-migrated-v1";

/**
 * Moves captures saved by earlier builds (an array in chrome.storage.local)
 * into IndexedDB once. The marker is written in the same transaction as the
 * records, so concurrent pages cannot import twice; legacy data is removed
 * only after the import committed.
 */
export async function migrateLegacyCaptures(
  legacy: LegacyStore,
): Promise<number> {
  const data = await legacy.get(["captures", "selectedCapture"]);
  if (!Array.isArray(data.captures)) return 0;
  const now = Date.now();
  const items = data.captures
    .map((value, index) => {
      if (!value || typeof value !== "object") return undefined;
      const capture = value as Record<string, unknown>;
      const table = { headers: capture.headers, rows: capture.rows };
      if (!isTableData(table)) return undefined;
      const caption =
        typeof capture.caption === "string" ? capture.caption.trim() : "";
      const meta: CaptureMeta = {
        id: newId(),
        name: cleanName(caption || `Saved table ${index + 1}`),
        createdAt: now - (data.captures as unknown[]).length + index,
        updatedAt: now,
        source: { url: "", title: "" },
        rowCount: table.rows.length,
        columnCount: table.headers.length,
        pages: 1,
        edited: false,
        bytes: estimateBytes(table),
      };
      return { meta, record: { id: meta.id, original: table } };
    })
    .filter(
      (item): item is { meta: CaptureMeta; record: CaptureRecord } => !!item,
    );
  let imported = 0;
  await write([META_STORE, DATA_STORE, KV_STORE], (transaction) => {
    const kv = transaction.objectStore(KV_STORE);
    const marker = kv.get(LEGACY_MARKER);
    marker.onsuccess = () => {
      if (marker.result) return;
      for (const item of items) {
        transaction.objectStore(META_STORE).add(item.meta);
        transaction.objectStore(DATA_STORE).add(item.record);
      }
      kv.put(now, LEGACY_MARKER);
      imported = items.length;
    };
  });
  await legacy.remove(["captures", "selectedCapture"]);
  if (imported) broadcast({ type: "saved", id: "" });
  return imported;
}
