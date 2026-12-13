import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";
import { deleteRows, fromTable, toWorking } from "../src/data/dataset";
import {
  clearCaptures,
  deleteCapture,
  getCapture,
  listCaptures,
  migrateLegacyCaptures,
  renameCapture,
  saveCapture,
  saveWorking,
  subscribeCaptures,
  type CaptureEvent,
} from "../src/storage/captures";
import {
  StorageQuotaError,
  formatBytes,
  isQuotaError,
  resetDatabaseConnection,
} from "../src/storage/db";

const table = {
  headers: ["A", "B"],
  rows: [
    ["1", "x"],
    ["2", "y"],
  ],
};
const source = { url: "https://example.test/page", title: "Example" };

beforeEach(() => {
  resetDatabaseConnection();
  globalThis.indexedDB = new IDBFactory();
});

describe("capture storage", () => {
  it("saves, lists, opens, renames and deletes", async () => {
    const first = await saveCapture({
      name: "  First   table ",
      table,
      source,
    });
    const second = await saveCapture({
      name: "",
      table,
      source,
      pages: 3,
      notes: ["note"],
    });
    expect(first.name).toBe("First table");
    expect(second.name).toBe("Untitled table");
    expect(second.pages).toBe(3);
    expect(first.id).not.toBe(second.id);
    expect((await listCaptures()).map((c) => c.id).sort()).toEqual(
      [first.id, second.id].sort(),
    );

    const opened = await getCapture(first.id);
    expect(opened?.record.original).toEqual(table);
    expect(opened?.meta.source).toEqual(source);

    const renamed = await renameCapture(first.id, "Renamed");
    expect(renamed.name).toBe("Renamed");
    expect((await getCapture(first.id))?.meta.name).toBe("Renamed");

    await deleteCapture(first.id);
    expect(await getCapture(first.id)).toBeUndefined();
    expect(await listCaptures()).toHaveLength(1);
    await clearCaptures();
    expect(await listCaptures()).toEqual([]);
  });

  it("rejects malformed tables without writing anything", async () => {
    await expect(
      saveCapture({
        name: "bad",
        table: { headers: ["A"], rows: [["1", "2"]] },
        source,
      }),
    ).rejects.toThrow(/malformed/);
    await expect(
      saveCapture({
        name: "bad",
        table: { headers: ["A"], rows: [[1 as unknown as string]] },
        source,
      }),
    ).rejects.toThrow();
    expect(await listCaptures()).toEqual([]);
  });

  it("persists edits separately from the original and can reset them", async () => {
    const meta = await saveCapture({ name: "t", table, source });
    const working = toWorking(deleteRows(fromTable(table), [0]));
    const edited = await saveWorking(meta.id, working);
    expect(edited.edited).toBe(true);
    expect(edited.rowCount).toBe(1);
    const opened = await getCapture(meta.id);
    expect(opened?.record.original).toEqual(table);
    expect(opened?.record.working?.rows).toHaveLength(1);
    const reset = await saveWorking(meta.id, null);
    expect(reset.edited).toBe(false);
    expect(reset.rowCount).toBe(2);
    expect((await getCapture(meta.id))?.record.working).toBeUndefined();
  });

  it("fails clearly when the capture was deleted meanwhile", async () => {
    const meta = await saveCapture({ name: "t", table, source });
    await deleteCapture(meta.id);
    await expect(renameCapture(meta.id, "x")).rejects.toThrow(
      /no longer exists/,
    );
    await expect(saveWorking(meta.id, null)).rejects.toThrow(
      /no longer exists/,
    );
  });

  it("does not lose concurrent writes (no read-modify-write of a shared list)", async () => {
    const saved = await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        saveCapture({ name: `t${i}`, table, source }),
      ),
    );
    expect(new Set(saved.map((m) => m.id)).size).toBe(25);
    await Promise.all(
      saved.map((meta, i) => renameCapture(meta.id, `renamed ${i}`)),
    );
    const list = await listCaptures();
    expect(list).toHaveLength(25);
    expect(list.every((meta) => meta.name.startsWith("renamed "))).toBe(true);
  });

  it("ignores corrupted working state when opening", async () => {
    const meta = await saveCapture({ name: "t", table, source });
    const { openDatabase, DATA_STORE } = await import("../src/storage/db");
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(DATA_STORE, "readwrite");
      transaction.objectStore(DATA_STORE).put({
        id: meta.id,
        original: table,
        working: { columns: "nope", rows: [[1, 2]] },
      });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    const opened = await getCapture(meta.id);
    expect(opened?.record.original).toEqual(table);
    expect(opened?.record.working).toBeUndefined();
  });

  it("stores large tables", async () => {
    const big = {
      headers: ["a", "b", "c"],
      rows: Array.from({ length: 50_000 }, (_, i) => [String(i), "x", "y"]),
    };
    const meta = await saveCapture({ name: "big", table: big, source });
    expect(meta.rowCount).toBe(50_000);
    expect((await getCapture(meta.id))?.record.original.rows[49_999]).toEqual([
      "49999",
      "x",
      "y",
    ]);
  });

  it("broadcasts changes to other extension pages", async () => {
    const events: CaptureEvent[] = [];
    const stop = subscribeCaptures((event) => events.push(event));
    const meta = await saveCapture({ name: "t", table, source });
    await deleteCapture(meta.id);
    await new Promise((resolve) => setTimeout(resolve, 50));
    stop();
    expect(events.map((e) => e.type)).toEqual(["saved", "deleted"]);
  });
});

describe("legacy migration", () => {
  function legacyStore(initial: Record<string, unknown>) {
    const data = { ...initial };
    return {
      data,
      get: async (keys: string[]) =>
        Object.fromEntries(
          keys.filter((k) => k in data).map((k) => [k, data[k]]),
        ),
      remove: async (keys: string[]) => {
        for (const key of keys) delete data[key];
      },
    };
  }

  it("imports valid captures once and removes the old data", async () => {
    const store = legacyStore({
      captures: [
        { caption: "Old", headers: ["A"], rows: [["1"]] },
        { caption: "", headers: ["B"], rows: [["2"]] },
        { headers: ["broken"], rows: [["1", "2"]] },
        "garbage",
      ],
      selectedCapture: 0,
      exportSettings: { format: "csv" },
    });
    expect(await migrateLegacyCaptures(store)).toBe(2);
    expect(store.data.captures).toBeUndefined();
    expect(store.data.exportSettings).toBeDefined();
    const names = (await listCaptures()).map((c) => c.name).sort();
    expect(names).toEqual(["Old", "Saved table 2"]);
  });

  it("does not import twice when two pages migrate at once", async () => {
    const legacy = {
      captures: [{ caption: "Old", headers: ["A"], rows: [["1"]] }],
    };
    const [a, b] = await Promise.all([
      migrateLegacyCaptures(legacyStore(legacy)),
      migrateLegacyCaptures(legacyStore(legacy)),
    ]);
    expect(a + b).toBe(1);
    expect(await listCaptures()).toHaveLength(1);
  });

  it("does nothing without legacy data", async () => {
    expect(await migrateLegacyCaptures(legacyStore({}))).toBe(0);
  });
});

describe("storage errors", () => {
  it("recognizes quota errors and explains them", () => {
    expect(isQuotaError(new DOMException("full", "QuotaExceededError"))).toBe(
      true,
    );
    expect(isQuotaError(new Error("x"))).toBe(false);
    expect(new StorageQuotaError(5 * 1024 * 1024).message).toMatch(/5\.0 MB/);
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
  });

  it("maps a quota failure during save to StorageQuotaError", async () => {
    const realFactory = globalThis.indexedDB;
    await saveCapture({ name: "warm", table, source });
    // Make the next transaction fail as a full disk would.
    const { openDatabase } = await import("../src/storage/db");
    const db = await openDatabase();
    const original = db.transaction.bind(db);
    db.transaction = ((...args: Parameters<IDBDatabase["transaction"]>) => {
      const transaction = original(...args);
      queueMicrotask(() => {
        Object.defineProperty(transaction, "error", {
          value: new DOMException("Quota exceeded", "QuotaExceededError"),
        });
        transaction.abort();
      });
      return transaction;
    }) as IDBDatabase["transaction"];
    await expect(
      saveCapture({ name: "x", table, source }),
    ).rejects.toBeInstanceOf(StorageQuotaError);
    db.transaction = original;
    globalThis.indexedDB = realFactory;
  });
});
