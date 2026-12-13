import { describe, expect, it } from "vitest";
import {
  XLSX_MAX_CELL_CHARS,
  XlsxLimitError,
  checkXlsxLimits,
  columnName,
  isNumericCell,
  sheetName,
  toXlsx,
  xmlText,
} from "../src/export/xlsx";
import { createZip, crc32 } from "../src/export/zip";

/** Minimal independent ZIP reader: central directory + inflate + CRC check. */
async function unzip(blob: Blob): Promise<Map<string, string>> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("No end of central directory");
  const count = view.getUint16(end + 10, true);
  let pointer = view.getUint32(end + 16, true);
  const files = new Map<string, string>();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(pointer, true)).toBe(0x02014b50);
    const flags = view.getUint16(pointer + 8, true);
    const method = view.getUint16(pointer + 10, true);
    const crc = view.getUint32(pointer + 16, true);
    const compressed = view.getUint32(pointer + 20, true);
    const size = view.getUint32(pointer + 24, true);
    const nameLength = view.getUint16(pointer + 28, true);
    const extraLength = view.getUint16(pointer + 30, true);
    const commentLength = view.getUint16(pointer + 32, true);
    const local = view.getUint32(pointer + 42, true);
    const name = decoder.decode(
      bytes.subarray(pointer + 46, pointer + 46 + nameLength),
    );
    expect(flags & 0x0800).toBe(0x0800); // UTF-8 names
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    const localName = view.getUint16(local + 26, true);
    const localExtra = view.getUint16(local + 28, true);
    const start = local + 30 + localName + localExtra;
    const data = bytes.subarray(start, start + compressed);
    let raw: Uint8Array;
    if (method === 0) raw = data;
    else {
      expect(method).toBe(8);
      const stream = new Blob([data])
        .stream()
        .pipeThrough(new DecompressionStream("deflate-raw"));
      raw = new Uint8Array(await new Response(stream).arrayBuffer());
    }
    expect(raw.length).toBe(size);
    expect(crc32(raw)).toBe(crc);
    files.set(name, decoder.decode(raw));
    pointer += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

describe("zip", () => {
  it("computes standard CRC-32", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });
  it("round-trips UTF-8 names and contents", async () => {
    const zip = await createZip([
      { name: "a.txt", chunks: ["hello ", "world"] },
      { name: "ü/é.txt", chunks: ["مرحبا 😀"] },
      { name: "empty.txt", chunks: [] },
    ]);
    const files = await unzip(zip);
    expect(files.get("a.txt")).toBe("hello world");
    expect(files.get("ü/é.txt")).toBe("مرحبا 😀");
    expect(files.get("empty.txt")).toBe("");
  });
});

describe("xlsx helpers", () => {
  it("names columns like spreadsheets", () => {
    expect([0, 25, 26, 27, 51, 52, 701, 702, 16383].map(columnName)).toEqual([
      "A",
      "Z",
      "AA",
      "AB",
      "AZ",
      "BA",
      "ZZ",
      "AAA",
      "XFD",
    ]);
  });
  it("escapes XML and characters XML cannot carry", () => {
    expect(xmlText("<a&b>")).toBe("&lt;a&amp;b&gt;");
    expect(xmlText("a\u0001b")).toBe("a_x0001_b");
    expect(xmlText("_x0041_")).toBe("_x005F_x0041_");
    expect(xmlText("tab\tline\n")).toBe("tab\tline\n");
  });
  it("detects only safe plain numbers", () => {
    expect(["1", "-2.5", "0", "12345678901234"].every(isNumericCell)).toBe(
      true,
    );
    expect(
      [
        "",
        "007",
        "1,000",
        "12%",
        "$5",
        "1234567890123456789",
        "0x10",
        "1.",
        " 1",
        "1e3",
      ].some(isNumericCell),
    ).toBe(false);
  });
  it("cleans sheet names", () => {
    expect(sheetName("Q1: [sales]/2024?")).toBe("Q1 sales 2024");
    expect(sheetName("")).toBe("Sheet1");
    expect(sheetName("x".repeat(50))).toHaveLength(31);
    expect(sheetName("'quoted'")).toBe("quoted");
  });
  it("refuses to truncate oversized cells", () => {
    expect(() =>
      checkXlsxLimits(
        { headers: ["A"], rows: [["x".repeat(XLSX_MAX_CELL_CHARS + 1)]] },
        true,
      ),
    ).toThrow(XlsxLimitError);
    expect(() =>
      checkXlsxLimits(
        { headers: ["A"], rows: [["x".repeat(XLSX_MAX_CELL_CHARS)]] },
        true,
      ),
    ).not.toThrow();
  });
});

describe("xlsx workbook", () => {
  it("writes a valid single-sheet workbook with inline strings and numbers", async () => {
    const blob = await toXlsx(
      {
        headers: ["Name", "Value", "Formula"],
        rows: [
          ["مرحبا 😀", "42", "=SUM(A1:A2)"],
          ["<b>&</b>", "-1.5", "@cmd"],
          ["line1\nline2", "007", ""],
        ],
      },
      { sheetName: "My <Sheet>" },
    );
    expect(blob.type).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    const files = await unzip(blob);
    expect([...files.keys()]).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/workbook.xml",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      "xl/worksheets/sheet1.xml",
    ]);
    expect(files.get("xl/workbook.xml")).toContain('name="My &lt;Sheet&gt;"');
    const sheet = files.get("xl/worksheets/sheet1.xml") ?? "";
    expect(sheet).toContain('<dimension ref="A1:C4"/>');
    expect(sheet).toContain('state="frozen"');
    expect(sheet).toContain(
      '<c r="A2" t="inlineStr"><is><t xml:space="preserve">مرحبا 😀</t></is></c>',
    );
    expect(sheet).toContain('<c r="B2"><v>42</v></c>');
    expect(sheet).toContain('<c r="B3"><v>-1.5</v></c>');
    // Leading zeros keep their text form.
    expect(sheet).toContain(
      '<c r="B4" t="inlineStr"><is><t xml:space="preserve">007</t></is></c>',
    );
    // Formula-like text is stored as text, never as a formula.
    expect(sheet).not.toContain("<f>");
    expect(sheet).toContain("=SUM(A1:A2)");
    expect(sheet).toContain("&lt;b&gt;&amp;&lt;/b&gt;");
    // Empty cells are omitted.
    expect(sheet).not.toContain('r="C4"');
    expect(sheet).toContain('<c r="A1" t="inlineStr" s="1">');
  });

  it("can store every value as text and omit headers", async () => {
    const files = await unzip(
      await toXlsx(
        { headers: ["A"], rows: [["1"]] },
        { includeHeaders: false, detectNumbers: false },
      ),
    );
    const sheet = files.get("xl/worksheets/sheet1.xml") ?? "";
    expect(sheet).toContain(
      '<c r="A1" t="inlineStr"><is><t xml:space="preserve">1</t></is></c>',
    );
    expect(sheet).not.toContain("frozen");
  });

  it("handles an empty table", async () => {
    const files = await unzip(await toXlsx({ headers: [], rows: [] }));
    expect(files.get("xl/worksheets/sheet1.xml")).toContain(
      '<dimension ref="A1:A1"/>',
    );
  });

  it("streams a large workbook", async () => {
    const rows = Array.from({ length: 20_000 }, (_, i) => [
      String(i),
      `row ${i}`,
      "x".repeat(20),
    ]);
    const files = await unzip(
      await toXlsx({ headers: ["i", "name", "pad"], rows }),
    );
    const sheet = files.get("xl/worksheets/sheet1.xml") ?? "";
    expect(sheet.match(/<row /g)).toHaveLength(20_001);
    expect(sheet).toContain(
      '<c r="B20001" t="inlineStr"><is><t xml:space="preserve">row 19999</t></is></c>',
    );
  });
});
