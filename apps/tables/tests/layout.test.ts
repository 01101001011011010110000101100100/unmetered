import { clampToBounds } from "@unmetered/ui";
import { describe, expect, it } from "vitest";
import { PANES, parseLayout } from "../src/ui/lib/layout";

describe("pane layout", () => {
  it("clamps widths to bounds and rejects non-finite values", () => {
    expect(clampToBounds(10, PANES.sidebar)).toBe(PANES.sidebar.min);
    expect(clampToBounds(9999, PANES.sidebar)).toBe(PANES.sidebar.max);
    expect(clampToBounds(300.4, PANES.sidebar)).toBe(300);
    expect(clampToBounds(Number.NaN, PANES.sidebar)).toBe(
      PANES.sidebar.default,
    );
  });

  it("parses stored widths and ignores malformed data", () => {
    expect(parseLayout(null)).toEqual({});
    expect(parseLayout("not json")).toEqual({});
    expect(parseLayout("[1,2]")).toEqual({});
    expect(
      parseLayout(
        JSON.stringify({ sidebar: 5000, candidates: "wide", other: 1 }),
      ),
    ).toEqual({ sidebar: PANES.sidebar.max });
    expect(parseLayout(JSON.stringify({ candidates: 300 }))).toEqual({
      candidates: 300,
    });
  });
});
