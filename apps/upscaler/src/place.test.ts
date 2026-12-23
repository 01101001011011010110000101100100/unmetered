import { expect, test } from "vitest";
import { fitZoom, settle, visibleTiles, zoomAt } from "./place";

const image = { width: 4000, height: 3000 };
const area = { width: 800, height: 700 };

test("an image fits into the area but is not enlarged further", () => {
  expect(fitZoom(image, area, 1)).toBe(0.2);
  expect(fitZoom({ width: 100, height: 50 }, area, 1)).toBe(1);
});

test("a small image is centered and a large one leaves no gap", () => {
  expect(settle({ zoom: 0.2, x: 50, y: 0 }, image, area)).toEqual({
    zoom: 0.2,
    x: 0,
    y: 50,
  });
  expect(settle({ zoom: 1, x: 30, y: -9000 }, image, area)).toEqual({
    zoom: 1,
    x: 0,
    y: -2300,
  });
});

test("zooming keeps the detail under the pointer", () => {
  const point = { x: 300, y: 200 };
  const before = { zoom: 0.5, x: -100, y: -50 };
  const after = zoomAt(before, 1, point);
  const detail = (p: typeof before) => [
    (point.x - p.x) / p.zoom,
    (point.y - p.y) / p.zoom,
  ];
  expect(detail(after)).toEqual(detail(before));
});

test("only the squares that can be seen are loaded", () => {
  expect(visibleTiles({ zoom: 1, x: 0, y: 0 }, image, area)).toEqual([[0, 0]]);
  expect(visibleTiles({ zoom: 1, x: -1000, y: 0 }, image, area)).toEqual([
    [0, 0],
    [1, 0],
  ]);
  expect(visibleTiles({ zoom: 0.2, x: 0, y: 0 }, image, area)).toHaveLength(12);
});
