import { describe, expect, it } from "vitest";
import {
  CHUNK_CELLS,
  chunkSize,
  isRows,
  parseOpenWorkspace,
  parsePageMessage,
  parsePopupRequest,
  parseSaveMessage,
  parseSaveReply,
} from "../src/messaging/protocol";
import {
  clampOptions,
  guessMode,
  mergePage,
  pageSignature,
  startCollection,
} from "../src/content/collect-logic";

const status = { state: "idle", pages: 0, rows: 0, tableName: "" };
const candidate = {
  id: "t1",
  number: 1,
  name: "Prices",
  source: "html",
  rows: 10,
  columns: 2,
  headers: ["A", "B"],
  sample: [["1", "2"]],
  kind: "data",
};

describe("popup → page requests", () => {
  it("accepts well-formed requests", () => {
    expect(parsePopupRequest({ type: "scan", reqId: 1 })).toEqual({
      type: "scan",
      reqId: 1,
    });
    expect(
      parsePopupRequest({
        type: "extract",
        reqId: 2,
        id: "t1",
        extra: "dropped",
      }),
    ).toEqual({
      type: "extract",
      reqId: 2,
      id: "t1",
    });
    expect(
      parsePopupRequest({ type: "highlight", ids: ["a"], selectedId: null }),
    ).toBeTruthy();
    expect(
      parsePopupRequest({ type: "collect-control", action: "pause" }),
    ).toBeTruthy();
  });
  it.each([
    null,
    "scan",
    [],
    { type: "scan" },
    { type: "scan", reqId: -1 },
    { type: "scan", reqId: 1.5 },
    { type: "extract", reqId: 1, id: "" },
    { type: "extract", reqId: 1, id: "x".repeat(65) },
    { type: "highlight", ids: "a", selectedId: null },
    { type: "highlight", ids: [1], selectedId: null },
    { type: "collect-control", action: "click-anything" },
    { type: "eval", code: "alert(1)" },
    { type: "__proto__" },
  ])("rejects %j", (value) => {
    expect(parsePopupRequest(value)).toBeNull();
  });
});

describe("page → popup messages", () => {
  it("validates scan results deeply", () => {
    const ok = {
      type: "scan-result",
      reqId: 1,
      tables: [candidate],
      selectedId: null,
      collection: status,
      page: { title: "x", url: "https://example.test" },
    };
    expect(parsePageMessage(ok)).toBeTruthy();
    expect(
      parsePageMessage({ ...ok, tables: [{ ...candidate, kind: "evil" }] }),
    ).toBeNull();
    expect(
      parsePageMessage({
        ...ok,
        tables: [{ ...candidate, name: "x".repeat(201) }],
      }),
    ).toBeNull();
    expect(
      parsePageMessage({ ...ok, collection: { ...status, state: "hacked" } }),
    ).toBeNull();
    expect(parsePageMessage({ ...ok, page: { title: 1, url: "" } })).toBeNull();
  });

  it("validates table metadata and chunks", () => {
    const meta = {
      type: "table-meta",
      reqId: 3,
      id: "t1",
      caption: "",
      headers: ["A", "B"],
      rowCount: 2,
      columnCount: 2,
      notes: [],
      pages: 1,
    };
    expect(parsePageMessage(meta)).toBeTruthy();
    expect(parsePageMessage({ ...meta, columnCount: 3 })).toBeNull();
    expect(
      parsePageMessage({
        type: "table-chunk",
        reqId: 3,
        start: 0,
        rows: [["a", "b"]],
      }),
    ).toBeTruthy();
    expect(
      parsePageMessage({
        type: "table-chunk",
        reqId: 3,
        start: 0,
        rows: [["a", 1]],
      }),
    ).toBeNull();
    expect(
      parsePageMessage({ type: "table-chunk", reqId: 3, start: -1, rows: [] }),
    ).toBeNull();
    expect(
      parsePageMessage({ type: "error", reqId: 3, message: "x".repeat(1001) }),
    ).toBeNull();
    expect(
      parsePageMessage({ type: "table-done", reqId: 3, elapsedMs: -1 }),
    ).toBeNull();
  });

  it("checks row shapes", () => {
    expect(isRows([["a"], ["b"]], 1)).toBe(true);
    expect(isRows([["a"], ["b", "c"]], 1)).toBe(false);
    expect(isRows([null])).toBe(false);
    expect(isRows("rows")).toBe(false);
  });
});

describe("save and workspace messages", () => {
  it("validates save streams", () => {
    expect(
      parseSaveMessage({
        type: "save-begin",
        name: "n",
        headers: ["A"],
        rowCount: 1,
        pages: 1,
        notes: [],
        source: { title: "", url: "" },
      }),
    ).toBeTruthy();
    expect(parseSaveMessage({ type: "save-begin", name: "n" })).toBeNull();
    expect(parseSaveMessage({ type: "save-chunk", rows: [[{}]] })).toBeNull();
    expect(parseSaveMessage({ type: "save-end" })).toEqual({
      type: "save-end",
    });
    expect(parseSaveReply({ type: "saved", id: "abc" })).toEqual({
      type: "saved",
      id: "abc",
    });
    expect(parseSaveReply({ type: "saved" })).toBeNull();
  });

  it("only opens the workspace for valid ids", () => {
    expect(parseOpenWorkspace({ type: "open-workspace" })).toEqual({
      type: "open-workspace",
    });
    expect(
      parseOpenWorkspace({ type: "open-workspace", captureId: "abc-1" }),
    ).toBeTruthy();
    expect(
      parseOpenWorkspace({ type: "open-workspace", captureId: 5 }),
    ).toBeNull();
    expect(
      parseOpenWorkspace({ type: "open-workspace", url: "https://evil.test" }),
    ).toEqual({
      type: "open-workspace",
    });
  });

  it("sizes chunks by cell count", () => {
    expect(chunkSize(1)).toBe(CHUNK_CELLS);
    expect(chunkSize(0)).toBe(CHUNK_CELLS);
    expect(chunkSize(100_000)).toBe(1);
    expect(chunkSize(10) * 10).toBeLessThanOrEqual(CHUNK_CELLS);
  });
});

describe("multi-page collection", () => {
  const page = (from: number, count: number, headers = ["n"]) => ({
    headers,
    rows: Array.from({ length: count }, (_, i) => [String(from + i)]),
  });

  it("appends next pages and stops on a repeated page", () => {
    const c = startCollection(page(1, 3), false);
    expect(mergePage(c, page(4, 3), "next")).toEqual({
      added: 3,
      repeated: false,
      columnsChanged: false,
    });
    expect(mergePage(c, page(4, 3), "next").repeated).toBe(true);
    expect(mergePage(c, page(1, 3), "next").repeated).toBe(true);
    expect(c.rows).toHaveLength(6);
    expect(c.pages).toBe(2);
  });

  it("keeps rows from pages that restart row indexes", () => {
    const c = startCollection({ ...page(1, 2), rowIndexes: [2, 3] }, false);
    mergePage(c, { ...page(3, 2), rowIndexes: [2, 3] }, "next");
    expect(c.rows.map((r) => r[0])).toEqual(["1", "2", "3", "4"]);
  });

  it("detects changed columns", () => {
    const c = startCollection(page(1, 2), false);
    expect(mergePage(c, page(3, 2, ["other"]), "next").columnsChanged).toBe(
      true,
    );
    expect(c.rows).toHaveLength(2);
  });

  it("adds only new rows for load-more tables", () => {
    const c = startCollection(page(1, 3), false);
    expect(mergePage(c, page(1, 6), "more").added).toBe(3);
    expect(mergePage(c, page(1, 6), "more").added).toBe(0);
    expect(c.rows.map((r) => r[0])).toEqual(["1", "2", "3", "4", "5", "6"]);
  });

  it("follows a moving window for virtualized scrolling", () => {
    const c = startCollection(page(1, 5), false);
    expect(mergePage(c, page(4, 5), "scroll").added).toBe(3);
    expect(c.rows.map((r) => r[0])).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
    ]);
  });

  it("uses aria-rowindex to merge windows exactly", () => {
    const c = startCollection({ ...page(1, 3), rowIndexes: [2, 3, 4] }, false);
    mergePage(
      c,
      { headers: ["n"], rows: [["3"], ["3"], ["5"]], rowIndexes: [4, 5, 6] },
      "scroll",
    );
    // Same text in different rows is preserved; the overlapping index is not.
    expect(c.rows.map((r) => r[0])).toEqual(["1", "2", "3", "3", "5"]);
  });

  it("removes duplicate rows only when asked", () => {
    const withDupes = { headers: ["n"], rows: [["a"], ["a"], ["b"]] };
    expect(startCollection(withDupes, false).rows).toHaveLength(3);
    expect(startCollection(withDupes, true).rows).toHaveLength(2);
  });

  it("fingerprints order and content", () => {
    expect(pageSignature([["a"], ["b"]])).not.toBe(
      pageSignature([["b"], ["a"]]),
    );
    expect(pageSignature([["a", "b"]])).not.toBe(pageSignature([["ab"]]));
    expect(pageSignature([])).toBe(pageSignature([]));
  });

  it("clamps user options to safe bounds", () => {
    expect(
      clampOptions({
        mode: "next",
        maxPages: 1e9,
        waitMs: 1,
        delayMs: Number.NaN,
        dedupe: true,
      }),
    ).toEqual({
      mode: "next",
      maxPages: 1000,
      waitMs: 1000,
      delayMs: 1000,
      dedupe: true,
    });
    expect(
      clampOptions({
        mode: "more",
        maxPages: 0,
        waitMs: 1e9,
        delayMs: 1,
        dedupe: false,
      }).maxPages,
    ).toBe(2);
  });

  it("guesses the mode from the control label", () => {
    expect(guessMode("Load more")).toBe("more");
    expect(guessMode("Show more results")).toBe("more");
    expect(guessMode("Next ›")).toBe("next");
    expect(guessMode("2")).toBe("next");
  });
});
