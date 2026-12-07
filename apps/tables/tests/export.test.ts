import { describe, expect, it } from "vitest";
import { serialize } from "../src/export";
import type { ExtractedTable } from "../src/extraction";
const table: ExtractedTable = {
  id: "t",
  caption: "",
  headers: ["Name", "Name"],
  rows: [["=SUM(1,2)", "A|B\n<script>"]],
  rowCount: 1,
  columnCount: 2,
};
describe("table exports", () => {
  it("preserves duplicate headers and Unicode-compatible data in JSON", () => {
    expect(JSON.parse(serialize(table, "json"))).toEqual({
      headers: table.headers,
      rows: table.rows,
    });
  });
  it("protects CSV formulas and quotes fields", () => {
    expect(serialize(table, "csv")).toContain('"\'=SUM(1,2)"');
  });
  it("escapes markdown pipes, line breaks and HTML", () => {
    expect(serialize(table, "markdown")).toContain("A\\|B<br>&lt;script&gt;");
  });
});
