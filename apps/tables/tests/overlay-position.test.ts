import { describe, expect, it } from "vitest";
import { needsScroll, toolbarPosition } from "../src/overlay-position";

describe("table visibility", () => {
  const viewport = { left: 0, top: 0, right: 800, bottom: 600 };
  it("avoids scrolling when a useful part of a tall table is visible", () => {
    expect(
      needsScroll({ left: 20, top: -200, right: 700, bottom: 1600 }, viewport),
    ).toBe(false);
  });
  it("scrolls to tables outside the viewport or clipped by a container", () => {
    expect(
      needsScroll({ left: 20, top: 800, right: 400, bottom: 1000 }, viewport),
    ).toBe(true);
    expect(
      needsScroll(
        { left: 20, top: 100, right: 400, bottom: 200 },
        { left: 0, top: 300, right: 500, bottom: 500 },
      ),
    ).toBe(true);
  });
});

describe("overlay toolbar placement", () => {
  it("keeps the toolbar within the viewport near the right and bottom edges", () => {
    expect(
      toolbarPosition(
        { left: 790, top: 590, right: 820, bottom: 610 },
        240,
        40,
        800,
        600,
      ),
    ).toEqual({ x: 556, y: 546 });
  });
  it("places the toolbar below a table near the top edge", () => {
    expect(
      toolbarPosition(
        { left: 20, top: 2, right: 300, bottom: 100 },
        200,
        40,
        800,
        600,
      ),
    ).toEqual({ x: 20, y: 104 });
  });
});
