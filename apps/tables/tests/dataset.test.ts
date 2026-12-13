import { describe, expect, it } from "vitest";
import {
  deleteRows,
  editCells,
  findReplace,
  fromTable,
  fromWorking,
  isWorkingState,
  moveColumn,
  removeColumns,
  removeDuplicates,
  removeEmptyColumns,
  removeEmptyRows,
  renameColumn,
  setColumnsHidden,
  toTable,
  toWorking,
  trimWhitespace,
  visibleColumns,
} from "../src/data/dataset";
import {
  createHistory,
  push,
  redo,
  undo,
  HISTORY_LIMIT,
} from "../src/data/history";
import {
  EMPTY_VIEW,
  computeView,
  isFiltered,
  sortRows,
} from "../src/data/view";

const original = {
  headers: ["Name", "Score", "City"],
  rows: [
    ["  Ada ", "10", "London"],
    ["Bob", "9", "Paris"],
    ["Ada", "10", "London"],
    ["", "", ""],
    ["Émile", "100", "Paris"],
  ],
};

describe("dataset transforms", () => {
  it("never mutates the original table", () => {
    const snapshot = JSON.stringify(original);
    let data = fromTable(original);
    data = editCells(data, [{ rowId: 0, key: 0, value: "X" }]);
    data = trimWhitespace(data).dataset;
    data = removeDuplicates(data).dataset;
    data = deleteRows(data, [1]);
    data = removeColumns(data, [2]);
    expect(data.columns.length).toBeGreaterThan(0);
    expect(JSON.stringify(original)).toBe(snapshot);
  });

  it("edits cells immutably and returns the same object when nothing changed", () => {
    const data = fromTable(original);
    expect(editCells(data, [{ rowId: 1, key: 0, value: "Bob" }])).toBe(data);
    const edited = editCells(data, [
      { rowId: 1, key: 0, value: "Robert" },
      { rowId: 99, key: 0, value: "ignored" },
    ]);
    expect(edited.rows[1].cells[0]).toBe("Robert");
    expect(data.rows[1].cells[0]).toBe("Bob");
    expect(edited.rows[0]).toBe(data.rows[0]);
  });

  it("renames, hides, moves and removes columns, and exports what is visible", () => {
    let data = fromTable(original);
    data = renameColumn(data, 1, "Points");
    data = moveColumn(data, 2, 0);
    data = setColumnsHidden(data, [0], true);
    expect(visibleColumns(data).map((c) => c.name)).toEqual(["City", "Points"]);
    expect(toTable(data).rows[1]).toEqual(["Paris", "9"]);
    data = removeColumns(data, [2]);
    expect(data.columns.map((c) => c.name)).toEqual(["Name", "Points"]);
    expect(moveColumn(data, 999, 0)).toBe(data);
  });

  it("removes duplicates on all or selected columns, keeping the first", () => {
    const data = trimWhitespace(fromTable(original)).dataset;
    const all = removeDuplicates(data);
    expect(all.removed).toBe(1);
    expect(all.dataset.rows.map((r) => r.id)).toEqual([0, 1, 3, 4]);
    const byCity = removeDuplicates(data, [2]);
    expect(byCity.dataset.rows.map((r) => r.cells[2])).toEqual([
      "London",
      "Paris",
      "",
    ]);
    expect(removeDuplicates(byCity.dataset, [2]).removed).toBe(0);
  });

  it("does not confuse cell boundaries when comparing rows", () => {
    const data = fromTable({
      headers: ["a", "b"],
      rows: [
        ["a b", "c"],
        ["a", "b c"],
      ],
    });
    expect(removeDuplicates(data).removed).toBe(0);
  });

  it("trims whitespace but keeps line breaks", () => {
    const data = fromTable({
      headers: ["a"],
      rows: [["  x \t y  "], [" line1 \n  line2 "], ["ok"]],
    });
    const result = trimWhitespace(data);
    expect(result.changed).toBe(2);
    expect(result.dataset.rows.map((r) => r.cells[0])).toEqual([
      "x y",
      "line1\nline2",
      "ok",
    ]);
  });

  it("removes empty rows and columns", () => {
    const data = fromTable({
      headers: ["a", "b"],
      rows: [
        ["1", ""],
        [" ", ""],
        ["2", " "],
      ],
    });
    expect(removeEmptyRows(data).dataset.rows).toHaveLength(2);
    const cols = removeEmptyColumns(data);
    expect(cols.removed).toBe(1);
    expect(cols.dataset.columns.map((c) => c.name)).toEqual(["a"]);
  });

  it("finds and replaces plain text (no regex injection)", () => {
    const data = fromTable({
      headers: ["a", "b"],
      rows: [
        ["a.b", "A.B"],
        ["axb", "$1"],
      ],
    });
    const result = findReplace(data, {
      find: ".",
      replace: "$&-",
      matchCase: false,
      wholeCell: false,
      keys: [0, 1],
    });
    expect(result.changed).toBe(2);
    expect(result.dataset.rows[0].cells).toEqual(["a$&-b", "A$&-B"]);
    expect(result.dataset.rows[1].cells).toEqual(["axb", "$1"]);
  });

  it("respects case, whole-cell, columns and row scope", () => {
    const data = fromTable({
      headers: ["a", "b"],
      rows: [
        ["Yes", "yes"],
        ["yes!", "YES"],
      ],
    });
    const caseSensitive = findReplace(data, {
      find: "yes",
      replace: "no",
      matchCase: true,
      wholeCell: false,
      keys: [0, 1],
    });
    expect(caseSensitive.dataset.rows.map((r) => r.cells)).toEqual([
      ["Yes", "no"],
      ["no!", "YES"],
    ]);
    const whole = findReplace(data, {
      find: "yes",
      replace: "Y",
      matchCase: false,
      wholeCell: true,
      keys: [0],
    });
    expect(whole.dataset.rows.map((r) => r.cells[0])).toEqual(["Y", "yes!"]);
    const scoped = findReplace(data, {
      find: "yes",
      replace: "-",
      matchCase: false,
      wholeCell: false,
      keys: [1],
      rowIds: new Set([1]),
    });
    expect(scoped.dataset.rows.map((r) => r.cells[1])).toEqual(["yes", "-"]);
    expect(
      findReplace(data, {
        find: "",
        replace: "x",
        matchCase: false,
        wholeCell: false,
        keys: [0],
      }).changed,
    ).toBe(0);
  });

  it("round-trips working state and validates stored data", () => {
    let data = fromTable(original);
    data = deleteRows(setColumnsHidden(data, [1], true), [0]);
    const working = toWorking(data);
    expect(isWorkingState(working)).toBe(true);
    const restored = fromWorking(working);
    expect(toTable(restored)).toEqual(toTable(data));
    expect(restored.nextRowId).toBeGreaterThan(
      Math.max(...restored.rows.map((r) => r.id)),
    );
    expect(isWorkingState({ columns: [{ key: "x" }], rows: [] })).toBe(false);
    expect(isWorkingState({ columns: [], rows: [[1]] })).toBe(false);
    expect(isWorkingState(null)).toBe(false);
  });
});

describe("view", () => {
  const data = fromTable(original);

  it("searches visible columns case-insensitively", () => {
    const rows = computeView(data, { ...EMPTY_VIEW, search: "paris" });
    expect(rows.map((r) => r.cells[0])).toEqual(["Bob", "Émile"]);
    const hidden = setColumnsHidden(data, [2], true);
    expect(
      computeView(hidden, { ...EMPTY_VIEW, search: "paris" }),
    ).toHaveLength(0);
  });

  it("combines per-column filters", () => {
    const rows = computeView(data, {
      ...EMPTY_VIEW,
      filters: { 2: "par", 1: "100" },
    });
    expect(rows.map((r) => r.cells[0])).toEqual(["Émile"]);
    expect(isFiltered({ ...EMPTY_VIEW, filters: { 1: "  " } })).toBe(false);
    expect(isFiltered({ ...EMPTY_VIEW, search: "x" })).toBe(true);
  });

  it("sorts numbers numerically and text by locale, empties last", () => {
    const asc = sortRows(data.rows, 1, "asc").map((r) => r.cells[1]);
    expect(asc).toEqual(["9", "10", "10", "100", ""]);
    const desc = sortRows(data.rows, 1, "desc").map((r) => r.cells[1]);
    expect(desc).toEqual(["100", "10", "10", "9", ""]);
    const names = sortRows(data.rows, 0, "asc").map((r) => r.cells[0].trim());
    expect(names).toEqual(["Ada", "Ada", "Bob", "Émile", ""]);
  });

  it("keeps a stable order for equal values", () => {
    const rows = sortRows(data.rows, 1, "asc");
    expect(rows.filter((r) => r.cells[1] === "10").map((r) => r.id)).toEqual([
      0, 2,
    ]);
  });

  it("does not modify the dataset when sorting", () => {
    const before = data.rows.map((r) => r.id);
    computeView(data, { ...EMPTY_VIEW, sort: { key: 1, direction: "desc" } });
    expect(data.rows.map((r) => r.id)).toEqual(before);
  });

  it("handles 100k rows within a reasonable time", () => {
    const big = fromTable({
      headers: ["n", "t"],
      rows: Array.from({ length: 100_000 }, (_, i) => [
        String((i * 7919) % 100_000),
        `item ${i}`,
      ]),
    });
    const started = performance.now();
    const rows = computeView(big, {
      search: "item 9",
      filters: {},
      sort: { key: 0, direction: "asc" },
    });
    const elapsed = performance.now() - started;
    expect(rows.length).toBe(11_111);
    expect(Number(rows[0].cells[0])).toBeLessThanOrEqual(
      Number(rows[1].cells[0]),
    );
    expect(elapsed).toBeLessThan(3000);
  });
});

describe("history", () => {
  it("undoes and redoes with labels", () => {
    let h = createHistory(1);
    h = push(h, 2, "two");
    h = push(h, 3, "three");
    h = undo(h);
    expect(h.present).toBe(2);
    expect(h.futureLabels).toEqual(["three"]);
    h = redo(h);
    expect(h.present).toBe(3);
    expect(h.labels).toEqual(["two", "three"]);
    h = undo(undo(h));
    expect(h.present).toBe(1);
    expect(undo(h)).toBe(h);
    h = push(h, 9, "nine");
    expect(h.future).toEqual([]);
    expect(redo(h)).toBe(h);
  });

  it("ignores no-op steps and caps memory", () => {
    let h = createHistory(0);
    expect(push(h, 0, "same")).toBe(h);
    for (let i = 1; i <= HISTORY_LIMIT + 20; i++) h = push(h, i, `step ${i}`);
    expect(h.past).toHaveLength(HISTORY_LIMIT);
    expect(h.labels).toHaveLength(HISTORY_LIMIT);
  });
});
