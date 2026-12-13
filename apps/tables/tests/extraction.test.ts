import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { detectTables, extractTable } from "../src/core/extraction";

function fixture(name: string): Document {
  return parseHTML(
    readFileSync(new URL(`./fixtures/${name}.html`, import.meta.url), "utf8"),
  ).document as unknown as Document;
}

describe("table extraction", () => {
  it("detects visible HTML tables and preserves Unicode, empty cells and line breaks", async () => {
    const tables = detectTables(fixture("standard"));
    expect(tables).toHaveLength(2);
    expect(await extractTable(tables[0])).toEqual({
      id: "table-1",
      caption: "Sales",
      headers: ["Name", "Value"],
      rows: [
        ["مرحبا 😀", '"yes",\nnext'],
        ["", "2"],
      ],
      rowCount: 2,
      columnCount: 2,
    });
    expect((await extractTable(tables[1])).rows).toEqual([["First", ""]]);
  });
  it("flattens spans, isolates nested tables, and handles empty and duplicate headers", async () => {
    const tables = detectTables(fixture("complex"));
    const outer = await extractTable(tables[0]);
    // A row-spanning header is not repeated ("Name", not "Name / Name").
    expect(outer.headers).toEqual(["Name", "Score / A", "Score / B"]);
    expect(outer.rows).toEqual([
      ["X", "1after", "2"],
      ["X", "3", "3"],
    ]);
    expect((await extractTable(tables[1])).rows).toEqual([["Nested"]]);
    expect(await extractTable(tables[2])).toMatchObject({
      rows: [],
      headers: [],
      columnCount: 0,
    });
    expect((await extractTable(tables[3])).headers).toEqual([
      "Same",
      "Same",
      "Column 3",
    ]);
    expect((await extractTable(tables[3])).rows).toEqual([["x", "", ""]]);
  });
  it("processes 10,000 rows and supports cancellation", async () => {
    const doc = parseHTML(
      `<html><body><table>${"<tr><td>value</td></tr>".repeat(10000)}</table></body></html>`,
    ).document as unknown as Document;
    const table = detectTables(doc)[0];
    const progress: number[] = [];
    expect(
      (await extractTable(table, { onProgress: (n) => progress.push(n) }))
        .rowCount,
    ).toBe(10000);
    expect(progress).toContain(10000);
    const controller = new AbortController();
    await expect(
      extractTable(table, {
        signal: controller.signal,
        onProgress: () => controller.abort(),
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("review regressions", () => {
  async function run(html: string) {
    const doc = parseHTML(`<html><body><table>${html}</table></body></html>`)
      .document as unknown as Document;
    return extractTable(detectTables(doc)[0]);
  }
  it("counts hidden rows in row spans", async () => {
    const result = await run(
      '<tbody><tr><td rowspan="2">A</td><td>B</td></tr><tr hidden><td>hidden</td></tr><tr><td>C</td><td>D</td></tr></tbody>',
    );
    expect(result.rows).toEqual([
      ["A", "B"],
      ["C", "D"],
    ]);
  });
  it("preserves block boundaries", async () => {
    expect(
      (await run("<tr><td><div>First</div><div>Second</div></td></tr>")).rows,
    ).toEqual([["First\nSecond"]]);
  });
  it("orders footer after header and body", async () => {
    const result = await run(
      "<tfoot><tr><td>Total</td></tr></tfoot><thead><tr><th>Name</th></tr></thead><tbody><tr><td>Item</td></tr></tbody>",
    );
    expect(result.headers).toEqual(["Name"]);
    expect(result.rows).toEqual([["Item"], ["Total"]]);
  });
  it("treats an empty rowspan as one", async () => {
    expect(
      (
        await run(
          '<tbody><tr><td rowspan="">A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr></tbody>',
        )
      ).rows,
    ).toEqual([
      ["A", "B"],
      ["C", "D"],
    ]);
  });
});

describe("large span safety", () => {
  it("allows cancellation while expanding a large span", async () => {
    const doc = parseHTML(
      `<html><body><table><tbody><tr><td rowspan="5000" colspan="1000">x</td></tr>${"<tr><td>y</td></tr>".repeat(4999)}</tbody></table></body></html>`,
    ).document as unknown as Document;
    const controller = new AbortController();
    const result = extractTable(detectTables(doc)[0], {
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 0);
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
  });
});

it("retains header-only tables as zero-data-row results", async () => {
  const doc = parseHTML(
    "<html><body><table><tr><th>Navigation</th><th>Links</th></tr></table></body></html>",
  ).document as unknown as Document;
  const tables = detectTables(doc);
  expect(tables).toHaveLength(1);
  expect(await extractTable(tables[0])).toMatchObject({
    headers: ["Navigation", "Links"],
    rowCount: 0,
    columnCount: 2,
  });
});
