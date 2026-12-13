export const DB_NAME = "unmetered-tables";
export const DB_VERSION = 1;
export const META_STORE = "meta";
export const DATA_STORE = "data";
export const KV_STORE = "kv";

export class StorageQuotaError extends Error {
  override name = "StorageQuotaError";
  constructor(bytes?: number) {
    super(
      `Not enough browser storage to save${bytes ? ` about ${formatBytes(bytes)}` : " this table"}. Delete saved tables you no longer need or free disk space, then try again.`,
    );
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function isQuotaError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    ((error as { name: string }).name === "QuotaExceededError" ||
      (error as { name: string }).name === "StorageQuotaError")
  );
}

let opening: Promise<IDBDatabase> | undefined;

export function openDatabase(
  factory: IDBFactory = indexedDB,
): Promise<IDBDatabase> {
  if (opening) return opening;
  opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      // Version 1 schema. Future versions must migrate existing stores
      // in place; never delete user data during an upgrade.
      if (!db.objectStoreNames.contains(META_STORE))
        db.createObjectStore(META_STORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(DATA_STORE))
        db.createObjectStore(DATA_STORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(KV_STORE))
        db.createObjectStore(KV_STORE);
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        opening = undefined;
      };
      resolve(db);
    };
    request.onerror = () => {
      opening = undefined;
      reject(request.error ?? new Error("Could not open local storage."));
    };
    request.onblocked = () => {
      opening = undefined;
      reject(
        new Error(
          "Local storage is busy in another Unmetered Tables window. Close it and try again.",
        ),
      );
    };
  });
  return opening;
}

/** Test helper: forget the cached connection. */
export function resetDatabaseConnection(): void {
  void opening?.then((db) => db.close()).catch(() => undefined);
  opening = undefined;
}

export function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new DOMException("Aborted", "AbortError"));
    transaction.onerror = () => reject(transaction.error);
  });
}
