import { describe, expect, it } from "vitest";
import {
  DEFAULT_EXPORT_SETTINGS,
  delimitedField,
  exportBlob,
  exportFileName,
  exportText,
  isFormulaLike,
  parseExportSettings,
  protectFormula,
  serialize,
  toClipboardTsv,
  uniqueHeaders,
} from "../src/export";

const table = {
  headers: ["Name", "Note", "Name"],
  rows: [
    ["Ada", 'said "hi", left', "x"],
    ["مرحبا 😀", "line1\nline2", ""],
    ["=1+2", "-12.5", "@SUM(A1)"],
  ],
};

describe("formula protection", () => {
  it.each([
    "=1+2",
    "+cmd",
    "-2+3",
    "@SUM(A1)",
    "＝1",
    "＋1",
    "－1",
    "＠x",
    "\t=1",
    " =1",
    "\r=1",
    "\u0000=1",
    '=HYPERLINK("http://x")',
  ])("protects %j", (value) => {
    expect(isFormulaLike(value)).toBe(true);
    expect(protectFormula(value)).toBe(`'${value}`);
  });
  it.each([
    "",
    "Ada",
    "12",
    "-12.5",
    "+3",
    "1e6",
    "-4%",
    "-1,234.5",
    "a=b",
    "email@x.com",
  ])("leaves %j unchanged", (value) => {
    expect(isFormulaLike(value)).toBe(false);
    expect(protectFormula(value)).toBe(value);
  });
});

describe("delimited text", () => {
  it("quotes only when needed (RFC 4180)", () => {
    expect(delimitedField("plain", ",", false)).toBe("plain");
    expect(delimitedField("a,b", ",", false)).toBe('"a,b"');
    expect(delimitedField('a"b', ",", false)).toBe('"a""b"');
    expect(delimitedField("a\nb", ",", false)).toBe('"a\nb"');
    expect(delimitedField(" lead", ",", false)).toBe('" lead"');
    expect(delimitedField("a;b", ";", false)).toBe('"a;b"');
    expect(delimitedField("=1", ",", true)).toBe("'=1");
  });

  it("serializes CSV with CRLF, Unicode, quotes and protection", async () => {
    const csv = await serialize(table, "csv");
    expect(csv).toBe(
      [
        "Name,Note,Name",
        'Ada,"said ""hi"", left",x',
        'مرحبا 😀,"line1\nline2",',
        "'=1+2,-12.5,'@SUM(A1)",
        "",
      ].join("\r\n"),
    );
  });

  it("can disable protection and headers, and use another delimiter", async () => {
    const csv = await serialize(table, "csv", {
      formulaProtection: false,
      includeHeaders: false,
      delimiter: ";",
    });
    expect(csv.split("\r\n")[2]).toBe("=1+2;-12.5;@SUM(A1)");
    expect(csv.startsWith("Ada;")).toBe(true);
  });

  it("serializes TSV with tabs regardless of the CSV delimiter", async () => {
    const tsv = await serialize(table, "tsv", { delimiter: ";" });
    expect(tsv.split("\r\n")[0]).toBe("Name\tNote\tName");
    expect(tsv.split("\r\n")[3]).toBe("'=1+2\t-12.5\t'@SUM(A1)");
  });

  it("protects clipboard TSV by default", () => {
    expect(toClipboardTsv([["=cmd|' /C calc'!A0", "ok"]])).toBe(
      "'=cmd|' /C calc'!A0\tok",
    );
    expect(toClipboardTsv([["=1"]], false)).toBe("=1");
    expect(toClipboardTsv([["a\tb", "c"]])).toBe('"a\tb"\tc');
  });
});

describe("JSON and Markdown", () => {
  it("writes objects with unique keys", async () => {
    const parsed = JSON.parse(await serialize(table, "json"));
    expect(parsed).toHaveLength(3);
    expect(Object.keys(parsed[0])).toEqual(["Name", "Note", "Name (2)"]);
    expect(parsed[1].Note).toBe("line1\nline2");
    // JSON is data, not a spreadsheet: no apostrophes added.
    expect(parsed[2].Name).toBe("=1+2");
  });

  it("writes arrays with headers", async () => {
    const parsed = JSON.parse(
      await serialize(table, "json", { jsonShape: "arrays" }),
    );
    expect(parsed.headers).toEqual(table.headers);
    expect(parsed.rows).toEqual(table.rows);
  });

  it("handles empty tables", async () => {
    expect(
      JSON.parse(await serialize({ headers: ["A"], rows: [] }, "json")),
    ).toEqual([]);
    expect(await serialize({ headers: ["A"], rows: [] }, "csv")).toBe("A\r\n");
  });

  it("escapes Markdown pipes, HTML and line breaks", async () => {
    const md = await serialize(
      {
        headers: ["A|B", "C"],
        rows: [
          ["<script>x</script>", "1\n2"],
          ["back\\slash", "&"],
        ],
      },
      "markdown",
    );
    expect(md).toBe(
      [
        "| A\\|B | C |",
        "| --- | --- |",
        "| &lt;script&gt;x&lt;/script&gt; | 1<br>2 |",
        "| back\\\\slash | &amp; |",
        "",
      ].join("\n"),
    );
  });

  it("generates unique, non-empty header keys", () => {
    expect(uniqueHeaders(["", "A", "A", " ", "A (2)"])).toEqual([
      "Column 1",
      "A",
      "A (2)",
      "Column 4",
      "A (2) (2)",
    ]);
  });
});

describe("export settings and files", () => {
  it("sanitizes stored settings", () => {
    expect(parseExportSettings(null)).toEqual(DEFAULT_EXPORT_SETTINGS);
    expect(
      parseExportSettings({
        format: "exe",
        delimiter: "x",
        bom: "yes",
        formulaProtection: false,
      }),
    ).toEqual({ ...DEFAULT_EXPORT_SETTINGS, formulaProtection: false });
    expect(parseExportSettings({ format: "xlsx", delimiter: ";" }).format).toBe(
      "xlsx",
    );
  });

  it("makes safe file names", () => {
    expect(exportFileName("Sales: Q1/Q2 <draft>", "csv")).toBe(
      "Sales Q1 Q2 draft.csv",
    );
    expect(exportFileName("..hidden", "json")).toBe("hidden.json");
    expect(exportFileName("   ", "markdown")).toBe("table.md");
    expect(exportFileName("report.xlsx", "xlsx")).toBe("report.xlsx");
    expect(exportFileName("a".repeat(500), "tsv")).toHaveLength(124);
  });

  it("adds a UTF-8 BOM only to CSV/TSV when enabled", async () => {
    const bytes = async (blob: Blob) =>
      new Uint8Array(await blob.arrayBuffer());
    const withBom = await bytes(
      await exportBlob(table, { ...DEFAULT_EXPORT_SETTINGS, format: "csv" }),
    );
    expect([...withBom.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const noBom = await bytes(
      await exportBlob(table, {
        ...DEFAULT_EXPORT_SETTINGS,
        format: "csv",
        bom: false,
      }),
    );
    expect(noBom[0]).toBe("N".charCodeAt(0));
    const json = await bytes(
      await exportBlob(table, { ...DEFAULT_EXPORT_SETTINGS, format: "json" }),
    );
    expect(json[0]).toBe("[".charCodeAt(0));
  });

  it("exports exactly the rows it is given at scale", async () => {
    const big = {
      headers: ["i", "v"],
      rows: Array.from({ length: 25_000 }, (_, i) => [String(i), `v${i}`]),
    };
    const csv = await exportText(big, "csv", DEFAULT_EXPORT_SETTINGS);
    const lines = csv.split("\r\n");
    expect(lines).toHaveLength(25_002);
    expect(lines[25_000]).toBe("24999,v24999");
  });

  it("stops when cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    const big = {
      headers: ["a"],
      rows: Array.from({ length: 10_000 }, () => ["x"]),
    };
    await expect(
      exportText(big, "csv", DEFAULT_EXPORT_SETTINGS, controller.signal),
    ).rejects.toThrow();
  });
});
