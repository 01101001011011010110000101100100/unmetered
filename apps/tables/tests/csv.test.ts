import { describe, expect, it } from "vitest";
import { toCsv } from "../src/csv";

describe("CSV export", () => {
  it("escapes data and protects spreadsheet formulas", () => {
    expect(
      toCsv({
        id: "table-1",
        caption: "",
        headers: ["Name", "Value"],
        rows: [
          ["a, b", "  =1+2"],
          ['a"b', "line\nnext"],
        ],
        rowCount: 2,
        columnCount: 2,
      }),
    ).toBe('"Name","Value"\r\n"a, b","\'  =1+2"\r\n"a""b","line\nnext"');
  });
});
