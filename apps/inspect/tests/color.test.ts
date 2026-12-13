import { describe, expect, it } from "vitest";
import {
  colorDistance,
  composite,
  contrastRatio,
  describeColor,
  formatColor,
  isLargeText,
  parseColor,
  suggestPassingColor,
  toHex,
  wcag,
  type RGBA,
} from "../src/core/color";

const hex = (value: string) => {
  const color = parseColor(value);
  if (!color) throw new Error(`unparsed ${value}`);
  return toHex(color);
};

describe("parseColor", () => {
  it("parses computed rgb forms", () => {
    expect(parseColor("rgb(255, 0, 0)")).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseColor("rgba(0, 0, 0, 0.5)")).toEqual({
      r: 0,
      g: 0,
      b: 0,
      a: 0.5,
    });
    expect(parseColor("rgb(10 20 30 / 25%)")).toEqual({
      r: 10,
      g: 20,
      b: 30,
      a: 0.25,
    });
  });

  it("parses hex, named and transparent", () => {
    expect(hex("#abc")).toBe("#aabbcc");
    expect(hex("#11223380")).toBe("#11223380");
    expect(hex("rebeccapurple")).toBe("#663399");
    expect(parseColor("transparent")?.a).toBe(0);
  });

  it("parses hsl, hwb, oklch, oklab, lab, lch and color()", () => {
    expect(hex("hsl(120 100% 50%)")).toBe("#00ff00");
    expect(hex("hsl(0, 100%, 50%)")).toBe("#ff0000");
    expect(hex("hwb(0 0% 0%)")).toBe("#ff0000");
    expect(hex("oklch(62.8% 0.2577 29.23)")).toBe("#ff0000");
    expect(hex("oklab(1 0 0)")).toBe("#ffffff");
    expect(hex("lab(54.29 80.82 69.91)")).toBe("#ff0000");
    expect(hex("lch(54.29 106.84 40.85)")).toBe("#ff0000");
    expect(hex("color(srgb 1 0.5 0)")).toBe("#ff8000");
    expect(hex("color(display-p3 1 1 1)")).toBe("#ffffff");
  });

  it("rejects malformed and hostile input", () => {
    for (const bad of [
      "",
      "rgb(",
      "rgb(1,2)",
      "#12",
      "#ggg",
      "url(x)",
      "expression(alert(1))",
      "a".repeat(5000),
      "color(xyz 1 1 1)",
    ])
      expect(parseColor(bad)).toBeNull();
    expect(parseColor(undefined as unknown as string)).toBeNull();
  });
});

describe("format", () => {
  const red: RGBA = { r: 255, g: 0, b: 0, a: 1 };
  it("formats all supported notations", () => {
    expect(formatColor(red, "hex")).toBe("#ff0000");
    expect(formatColor(red, "rgb")).toBe("rgb(255 0 0)");
    expect(formatColor(red, "hsl")).toBe("hsl(0 100% 50%)");
    expect(formatColor(red, "oklch")).toMatch(
      /^oklch\(62\.8% 0\.25\d 29\.\d\)$/,
    );
    expect(formatColor({ ...red, a: 0.5 }, "rgb")).toBe("rgb(255 0 0 / 0.5)");
    expect(formatColor({ ...red, a: 0.5 }, "hex")).toBe("#ff000080");
  });

  it("names colors for variables", () => {
    expect(describeColor({ r: 0, g: 0, b: 0, a: 1 })).toBe("black");
    expect(describeColor({ r: 255, g: 255, b: 255, a: 1 })).toBe("white");
    expect(describeColor({ r: 30, g: 60, b: 200, a: 1 })).toContain("blue");
  });
});

describe("contrast", () => {
  const black = parseColor("#000")!;
  const white = parseColor("#fff")!;
  it("matches WCAG reference values", () => {
    expect(contrastRatio(black, white)).toBe(21);
    expect(contrastRatio(parseColor("#777")!, white)).toBeCloseTo(4.48, 1);
    expect(contrastRatio(white, white)).toBe(1);
  });

  it("composites translucent foreground over background", () => {
    const halfBlack = { ...black, a: 0.5 };
    expect(toHex(composite(halfBlack, white))).toBe("#808080");
    expect(contrastRatio(halfBlack, white)).toBeLessThan(5);
  });

  it("classifies levels and large text", () => {
    expect(wcag(4.6, false).level).toBe("AA");
    expect(wcag(3.2, false).level).toBe("Fail");
    expect(wcag(3.2, true).level).toBe("AA");
    expect(wcag(7.1, false).level).toBe("AAA");
    expect(isLargeText(24, 400)).toBe(true);
    expect(isLargeText(19, 700)).toBe(true);
    expect(isLargeText(19, 400)).toBe(false);
  });

  it("suggests a nearby passing color", () => {
    const gray = parseColor("#999")!;
    const fixed = suggestPassingColor(gray, white, 4.5)!;
    expect(contrastRatio(fixed, white)).toBeGreaterThanOrEqual(4.5);
    expect(colorDistance(fixed, gray)).toBeLessThan(0.3);
    expect(suggestPassingColor(black, white, 4.5)).toEqual(black);
  });
});
