import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import {
  describeTable,
  discoverTables,
  sortCandidates,
} from "../src/core/discovery";
import { extractTable } from "../src/core/extraction";

function load(html: string): Document {
  return parseHTML(html).document as unknown as Document;
}
function fixture(name: string): Document {
  return load(
    readFileSync(new URL(`./fixtures/${name}.html`, import.meta.url), "utf8"),
  );
}

describe("table discovery", () => {
  const found = discoverTables(fixture("hostile"));
  const byName = (name: string) =>
    found.find((item) => item.meta.name === name);

  it("finds rendered HTML and ARIA tables but not hidden ones", () => {
    expect(found).toHaveLength(7);
    expect(
      found.some((item) =>
        item.element.textContent?.includes("invisible table"),
      ),
    ).toBe(false);
  });

  it("names tables without using hidden captions or hidden heading text", () => {
    const first = found[0].meta;
    expect(first.name).toBe("Accounts");
    expect(first.name).not.toContain("Hidden caption");
    expect(first.name).not.toContain("SECRET");
    expect(byName("Virtual grid")).toBeTruthy();
    expect(byName("Labelled by paragraph")).toBeTruthy();
    expect(byName("Screen reader caption")).toBeTruthy();
  });

  it("reports bounded headers, samples and counts", () => {
    const first = found[0].meta;
    expect(first.headers).toEqual(["Name", "Value", "Control"]);
    expect(first.rows).toBe(4);
    expect(first.columns).toBe(3);
    expect(first.sample.length).toBeLessThanOrEqual(3);
    expect(first.sample[0][2]).toBe("typed");
    expect(first.kind).toBe("data");
  });

  it("classifies layout tables without dropping them", () => {
    const kinds = found.map((item) => [item.meta.kind, item.meta.reason]);
    expect(kinds).toContainEqual(["layout", "Marked as presentation"]);
    expect(kinds).toContainEqual(["layout", "Looks like navigation"]);
    expect(kinds).toContainEqual(["layout", "Single cell"]);
  });

  it("flags virtualized ARIA grids", () => {
    const grid = byName("Virtual grid")?.meta;
    expect(grid?.source).toBe("aria");
    expect(grid?.virtualized).toEqual({ rendered: 3, total: 5000 });
    expect(grid?.rows).toBe(2);
  });

  it("puts data tables first in document order", () => {
    const sorted = sortCandidates(
      found.map((item, number) => ({ ...item.meta, number })),
    );
    const firstLayout = sorted.findIndex((item) => item.kind !== "data");
    expect(
      sorted.slice(firstLayout).every((item) => item.kind !== "data"),
    ).toBe(true);
    expect(sorted[0].number).toBe(0);
  });

  it("stays bounded on huge tables", () => {
    const doc = load(
      `<html><body><table><tr>${"<th>h</th>".repeat(40)}</tr>${`<tr>${"<td>v</td>".repeat(40)}</tr>`.repeat(5_000)}</table></body></html>`,
    );
    const started = performance.now();
    const meta = describeTable(doc.querySelector("table") as HTMLElement);
    // Only a bounded probe is read: timing does not grow with row count.
    expect(performance.now() - started).toBeLessThan(1500);
    expect(meta.rows).toBe(5_000);
    expect(meta.headers).toHaveLength(8);
    expect(meta.sample[0]).toHaveLength(8);
  });
});

describe("hostile content extraction", () => {
  it("extracts text only, never executing or keeping markup", async () => {
    const doc = fixture("hostile");
    const table = discoverTables(doc)[0].element;
    const result = await extractTable(table);
    expect(result.headers).toEqual(["Name", "Value", "Control"]);
    expect(result.rows).toEqual([
      [
        "<img src=x onerror=\"document.title='pwned'\">",
        '=HYPERLINK("http://evil.test","click")',
        "typed",
      ],
      ["Right-to-left: שלום עולם", "Emoji 👩‍👩‍👧 and combining é", "two"],
      ["visible", "after template", "✓"],
    ]);
    expect(JSON.stringify(result)).not.toContain("hunter2");
    expect(JSON.stringify(result)).not.toContain("__pageScriptRan");
  });

  it("handles empty and malformed tables", async () => {
    const doc = load(
      "<html><body><table></table><table><tr></tr><tr><td>a<td>b</tr><tr><td colspan='-3'>c</td><td rowspan='99999'>d</td></tr></table></body></html>",
    );
    const found = discoverTables(doc);
    const results = await Promise.all(
      found.map((item) => extractTable(item.element)),
    );
    for (const result of results)
      for (const row of result.rows)
        expect(row).toHaveLength(result.columnCount);
  });
});
