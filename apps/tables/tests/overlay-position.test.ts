import { describe, expect, it } from "vitest";
import { toolbarPosition } from "../src/overlay-position";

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
