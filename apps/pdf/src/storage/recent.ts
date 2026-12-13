import { LIMITS } from "../core/limits";

/**
 * Recent files, kept only when the user turns the option on. Stored in this
 * extension's IndexedDB on this device; "Clear" and turning the option off
 * delete everything.
 */
export interface RecentFile {
  id: string;
  name: string;
  size: number;
  addedAt: number;
  bytes: Uint8Array;
}

export type RecentSummary = Omit<RecentFile, "bytes">;

const DB = "unmetered-pdf";
const STORE = "recent";

function open(factory: IDBFactory = indexedDB): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE))
        db.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => Promise<T>,
  factory?: IDBFactory,
): Promise<T> {
  const db = await open(factory);
  try {
    const tx = db.transaction(STORE, mode);
    const result = await run(tx.objectStore(STORE));
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    return result;
  } finally {
    db.close();
  }
}

export async function listRecent(
  factory?: IDBFactory,
): Promise<RecentSummary[]> {
  const all = await withStore(
    "readonly",
    (store) => done(store.getAll() as IDBRequest<RecentFile[]>),
    factory,
  );
  return all
    .map(({ id, name, size, addedAt }) => ({ id, name, size, addedAt }))
    .sort((a, b) => b.addedAt - a.addedAt);
}

export async function getRecent(
  id: string,
  factory?: IDBFactory,
): Promise<RecentFile | undefined> {
  return withStore(
    "readonly",
    (store) => done(store.get(id) as IDBRequest<RecentFile | undefined>),
    factory,
  );
}

/** Adds or refreshes a file; keeps the newest LIMITS.maxRecent entries. */
export async function rememberFile(
  file: { name: string; bytes: Uint8Array },
  factory?: IDBFactory,
): Promise<boolean> {
  if (file.bytes.length > LIMITS.maxRecentBytes) return false;
  const existing = await listRecent(factory);
  const same = existing.find(
    (e) => e.name === file.name && e.size === file.bytes.length,
  );
  const id =
    same?.id ??
    `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  await withStore(
    "readwrite",
    async (store) => {
      store.put({
        id,
        name: file.name,
        size: file.bytes.length,
        addedAt: Date.now(),
        bytes: file.bytes,
      } satisfies RecentFile);
      const keep = new Set(
        [id, ...existing.filter((e) => e.id !== id).map((e) => e.id)].slice(
          0,
          LIMITS.maxRecent,
        ),
      );
      for (const entry of existing)
        if (!keep.has(entry.id)) store.delete(entry.id);
    },
    factory,
  );
  return true;
}

export async function forgetRecent(id: string, factory?: IDBFactory) {
  await withStore("readwrite", async (store) => void store.delete(id), factory);
}

export async function clearRecent(factory?: IDBFactory) {
  await withStore("readwrite", async (store) => void store.clear(), factory);
}
