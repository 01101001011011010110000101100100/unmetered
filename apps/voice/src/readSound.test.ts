import { expect, test } from "vitest";
import { mix } from "./readSound";

test("channels are averaged, limited and cut", () => {
  const left = new Float32Array([1, 0.5, -3, 0]);
  const right = new Float32Array([0, 0.5, -3, 0]);
  expect([...mix([left, right], 3)]).toEqual([16384, 16384, -32767]);
  expect([...mix([left], 9)]).toHaveLength(4);
  expect(mix([], 9)).toHaveLength(0);
});
