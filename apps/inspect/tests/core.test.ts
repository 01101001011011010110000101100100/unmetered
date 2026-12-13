import { describe, expect, it } from "vitest";
import {
  buildDeclarations,
  generateCode,
  toTailwind,
  type Snapshot,
} from "../src/core/css-gen";
import {
  exportAse,
  exportPaletteText,
  exportTypography,
  paletteNames,
} from "../src/core/exports";
import {
  convertUnits,
  safeFileName,
  slug,
  tidyValue,
} from "../src/core/format";
import {
  downloadPath,
  fileNameFromUrl,
  formatFromUrl,
  isDownloadableUrl,
  parseDownloadRequest,
} from "../src/core/messages";
import { DEFAULT_SETTINGS, parseSettings } from "../src/core/settings";
import {
  compareSpecificity,
  matchedSpecificity,
  specificity,
  stripStates,
} from "../src/core/specificity";
import {
  classifyRole,
  groupTextStyles,
  summarizeFamilies,
  type TextSample,
} from "../src/core/typography";
import {
  extractColorTokens,
  extractGradients,
  extractUrls,
  familyList,
  parseShadows,
  primaryFamily,
  splitTopLevel,
} from "../src/core/values";
import { createZip, crc32, uniqueNames } from "../src/core/zip";

describe("values", () => {
  it("splits at top level only", () => {
    expect(splitTopLevel("a, rgb(1, 2, 3), 'x,y'")).toEqual([
      "a",
      "rgb(1, 2, 3)",
      "'x,y'",
    ]);
  });

  it("extracts colors from shadows and gradients", () => {
    expect(
      extractColorTokens(
        "rgba(0, 0, 0, 0.1) 0px 1px 2px 0px, rgb(255, 0, 0) 0px 0px 0px 1px inset",
      ),
    ).toEqual(["rgba(0, 0, 0, 0.1)", "rgb(255, 0, 0)"]);
    expect(
      extractColorTokens(
        "linear-gradient(90deg, oklch(0.7 0.1 200) 0%, #fff 100%)",
      ),
    ).toEqual(["oklch(0.7 0.1 200)", "#fff"]);
    expect(extractColorTokens("none")).toEqual([]);
  });

  it("parses shadows", () => {
    const [shadow] = parseShadows("rgba(0, 0, 0, 0.2) 0px 4px 12px -2px inset");
    expect(shadow).toMatchObject({
      inset: true,
      x: "0px",
      y: "4px",
      blur: "12px",
      spread: "-2px",
      color: "rgba(0, 0, 0, 0.2)",
    });
    expect(parseShadows("none")).toEqual([]);
  });

  it("extracts gradients and urls", () => {
    const value =
      'url("a.png"), linear-gradient(red, blue), url(b.svg), radial-gradient(circle, #000, #fff)';
    expect(extractGradients(value)).toHaveLength(2);
    expect(extractUrls(value)).toEqual(["a.png", "b.svg"]);
    expect(extractUrls('url("x\\"y.png")')).toEqual(['x"y.png']);
  });

  it("reads font stacks", () => {
    expect(primaryFamily('"Inter Variable", system-ui, sans-serif')).toBe(
      "Inter Variable",
    );
    expect(familyList("Georgia, serif")).toEqual(["Georgia", "serif"]);
  });
});

describe("format", () => {
  it("converts px to rem", () => {
    expect(convertUnits("16px 8px 0px", "rem")).toBe("1rem 0.5rem 0");
    expect(convertUnits("20px", "rem", 10)).toBe("2rem");
    expect(convertUnits("16px", "px")).toBe("16px");
    expect(tidyValue("12.34567px")).toBe("12.35px");
  });

  it("sanitizes names", () => {
    expect(safeFileName('../a<b>:"c"/d.png')).toBe("a-b-c-d.png");
    expect(safeFileName("CON")).toBe("file");
    expect(safeFileName("")).toBe("file");
    expect(slug("Dark Blue")).toBe("dark-blue");
    expect(slug("123")).toBe("item-123");
  });
});

const snap = (extra: Snapshot = {}): Snapshot => ({
  display: "flex",
  position: "static",
  width: "320px",
  height: "48px",
  "margin-top": "0px",
  "margin-right": "0px",
  "margin-bottom": "16px",
  "margin-left": "0px",
  "padding-top": "8px",
  "padding-right": "16px",
  "padding-bottom": "8px",
  "padding-left": "16px",
  "font-family": "Inter, sans-serif",
  "font-size": "14px",
  "font-weight": "600",
  "line-height": "20px",
  color: "rgb(255, 255, 255)",
  "background-color": "rgb(37, 99, 235)",
  "border-top-width": "1px",
  "border-right-width": "1px",
  "border-bottom-width": "1px",
  "border-left-width": "1px",
  "border-top-style": "solid",
  "border-right-style": "solid",
  "border-bottom-style": "solid",
  "border-left-style": "solid",
  "border-top-color": "rgb(0, 0, 0)",
  "border-right-color": "rgb(0, 0, 0)",
  "border-bottom-color": "rgb(0, 0, 0)",
  "border-left-color": "rgb(0, 0, 0)",
  "border-top-left-radius": "8px",
  "border-top-right-radius": "8px",
  "border-bottom-right-radius": "8px",
  "border-bottom-left-radius": "8px",
  "justify-content": "center",
  "align-items": "center",
  gap: "8px",
  "box-shadow": "none",
  opacity: "1",
  ...extra,
});

describe("css generation", () => {
  const options = {
    unit: "px" as const,
    remBase: 16,
    colorFormat: "hex" as const,
  };

  it("builds shorthand declarations and drops defaults", () => {
    const declarations = buildDeclarations(snap(), "button", options);
    const map = Object.fromEntries(
      declarations.map((d) => [d.property, d.value]),
    );
    expect(map.padding).toBe("8px 16px");
    expect(map.margin).toBe("0px 0px 16px");
    expect(map.border).toBe("1px solid #000000");
    expect(map["border-radius"]).toBe("8px");
    expect(map["background-color"]).toBe("#2563eb");
    expect(map.opacity).toBeUndefined();
    expect(map["box-shadow"]).toBeUndefined();
    expect(map.position).toBeUndefined();
  });

  it("outputs css, react and tailwind", () => {
    const css = generateCode("css", snap(), "button", options, ".btn");
    expect(css).toMatch(/^\.btn \{\n/);
    expect(css).toContain("  font-weight: 600;");
    const react = generateCode("react", snap(), "button", options);
    expect(react).toContain('backgroundColor: "#2563eb",');
    expect(react).toContain("fontWeight: 600,");
    const tw = generateCode("tailwind", snap(), "button", options);
    for (const cls of [
      "flex",
      "px-4",
      "py-2",
      "mb-4",
      "text-sm",
      "font-semibold",
      "bg-[#2563eb]",
      "text-white",
      "rounded-lg",
      "border",
      "border-black",
      "justify-center",
      "items-center",
      "gap-2",
      "w-80",
      "h-12",
    ])
      expect(tw.split(" ")).toContain(cls);
  });

  it("honours rem units", () => {
    const css = generateCode("css", snap(), "button", {
      ...options,
      unit: "rem",
    });
    expect(css).toContain("padding: 0.5rem 1rem;");
    expect(css).toContain("font-size: 0.875rem;");
  });

  it("handles an empty snapshot", () => {
    expect(generateCode("css", {}, "div", options)).toBe(".element {\n}");
    expect(toTailwind([])).toBe("");
  });
});

describe("exports", () => {
  const entries = [
    { color: { r: 0, g: 0, b: 0, a: 1 }, count: 10, categories: ["text"] },
    {
      color: { r: 10, g: 10, b: 10, a: 1 },
      count: 2,
      categories: ["background"],
    },
    {
      color: { r: 37, g: 99, b: 235, a: 1 },
      count: 3,
      categories: ["background"],
    },
  ];

  it("names palette entries uniquely", () => {
    const names = paletteNames(entries);
    expect(new Set(names).size).toBe(3);
    expect(names[0]).toBe("black");
  });

  it("writes text formats", () => {
    expect(exportPaletteText(entries, "css")).toContain("--black: #000000;");
    expect(exportPaletteText(entries, "scss")).toContain("$black: #000000;");
    expect(exportPaletteText(entries, "tailwind")).toContain(
      "--color-black: #000000;",
    );
    expect(JSON.parse(exportPaletteText(entries, "json")).colors).toHaveLength(
      3,
    );
    expect(exportPaletteText(entries, "gpl")).toMatch(/^GIMP Palette\n/);
    expect(
      exportPaletteText(entries, "css", "hex", "evil */ body{}"),
    ).not.toContain("*/ body");
  });

  it("writes a valid ASE header and blocks", () => {
    const bytes = exportAse(entries);
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe("ASEF");
    const view = new DataView(bytes.buffer);
    expect(view.getUint16(4)).toBe(1);
    expect(view.getUint32(8)).toBe(3);
    expect(view.getUint16(12)).toBe(1);
    const firstLength = view.getUint32(14);
    expect(bytes.length).toBeGreaterThan(12 + firstLength);
  });

  it("exports typography", () => {
    const style = {
      role: "Heading",
      family: '"Inter", sans-serif',
      size: 32,
      weight: 700,
      lineHeight: "40px",
      letterSpacing: "normal",
      italic: false,
      transform: "none",
      color: { r: 0, g: 0, b: 0, a: 1 },
      count: 3,
    };
    const css = exportTypography([style, style], "css", "rem");
    expect(css).toContain(".heading-32 {");
    expect(css).toContain(".heading-32-2 {");
    expect(css).toContain("font-size: 2rem;");
    expect(JSON.parse(exportTypography([style], "json"))[0].fontWeight).toBe(
      700,
    );
  });
});

describe("zip", () => {
  it("computes crc32", () => {
    expect(crc32(new TextEncoder().encode("hello"))).toBe(0x3610a686);
  });

  it("writes a readable stored archive", () => {
    const zip = createZip([
      { name: "a.txt", data: new TextEncoder().encode("hi") },
      { name: "a.txt", data: new Uint8Array([1, 2, 3]) },
    ]);
    const view = new DataView(zip.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    const end = zip.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
  });

  it("dedupes and strips traversal from names", () => {
    expect(uniqueNames(["../../x.png", "x.png", "X.PNG", ""])).toEqual([
      "x.png",
      "x-2.png",
      "X-3.PNG",
      "file",
    ]);
  });
});

describe("specificity", () => {
  it("computes common cases", () => {
    expect(specificity("#a .b c")).toEqual([1, 1, 1]);
    expect(specificity("a:hover::before")).toEqual([0, 1, 2]);
    expect(specificity(":where(#x) .y")).toEqual([0, 1, 0]);
    expect(specificity(":is(#x, .y) z")).toEqual([1, 0, 1]);
    expect(specificity("[type=text]")).toEqual([0, 1, 0]);
    expect(compareSpecificity([0, 2, 0], [0, 1, 5])).toBeGreaterThan(0);
  });

  it("picks the most specific matching selector", () => {
    const result = matchedSpecificity(".a, #b, p", (s) => s !== "#b");
    expect(result).toEqual([0, 1, 0]);
    expect(
      matchedSpecificity("::bad(", () => {
        throw new Error("x");
      }),
    ).toBeNull();
  });

  it("strips interaction states", () => {
    expect(stripStates("a:hover")).toEqual({ states: ["hover"], base: "a" });
    expect(stripStates(".btn:focus-visible .icon")).toEqual({
      states: ["focus-visible"],
      base: ".btn .icon",
    });
    expect(stripStates(":hover > span")?.base).toBe("* > span");
    expect(stripStates(".plain")).toBeNull();
  });
});

describe("typography", () => {
  const sample = (over: Partial<TextSample>): TextSample => ({
    tag: "p",
    fontFamily: "Inter, sans-serif",
    fontSize: "16px",
    fontWeight: "400",
    lineHeight: "24px",
    letterSpacing: "normal",
    fontStyle: "normal",
    textTransform: "none",
    color: "rgb(0, 0, 0)",
    id: 1,
    ...over,
  });

  it("classifies roles", () => {
    expect(classifyRole("h2", null, 24)).toBe("Heading");
    expect(classifyRole("div", "heading", 24)).toBe("Heading");
    expect(classifyRole("a", null, 16)).toBe("Link");
    expect(classifyRole("span", null, 11)).toBe("Caption");
    expect(classifyRole("p", null, 16)).toBe("Body");
  });

  it("groups identical styles and orders headings first", () => {
    const styles = groupTextStyles([
      sample({ id: 1 }),
      sample({ id: 2 }),
      sample({ id: 3, tag: "h1", fontSize: "40px", fontWeight: "700" }),
    ]);
    expect(styles).toHaveLength(2);
    expect(styles[0].role).toBe("Heading");
    expect(styles[1].count).toBe(2);
    expect(styles[1].ids).toEqual([1, 2]);
    const families = summarizeFamilies(styles);
    expect(families[0]).toMatchObject({
      family: "Inter",
      weights: [400, 700],
      count: 3,
    });
  });
});

describe("messages and settings", () => {
  it("validates download requests", () => {
    expect(
      parseDownloadRequest({
        type: "inspect/download",
        url: "https://x.test/a.png",
        filename: "a.png",
      }),
    ).not.toBeNull();
    expect(
      parseDownloadRequest({
        type: "inspect/download",
        url: "javascript:alert(1)",
      }),
    ).toBeNull();
    expect(
      parseDownloadRequest({
        type: "inspect/download",
        url: "file:///etc/passwd",
      }),
    ).toBeNull();
    expect(
      parseDownloadRequest({
        type: "inspect/download",
        url: "chrome-extension://x/a",
      }),
    ).toBeNull();
    expect(
      parseDownloadRequest({ type: "other", url: "https://x.test" }),
    ).toBeNull();
    expect(parseDownloadRequest(null)).toBeNull();
    expect(isDownloadableUrl("data:image/png;base64,AAAA")).toBe(true);
    expect(isDownloadableUrl("data:text/html,<script>")).toBe(false);
  });

  it("builds safe paths and names", () => {
    expect(downloadPath("www.example.com", "../../evil.exe")).toBe(
      "Unmetered Inspect/example.com/evil.exe",
    );
    expect(fileNameFromUrl("https://x.test/img/logo.png?v=2")).toBe("logo.png");
    expect(fileNameFromUrl("https://x.test/", "png")).toBe("x.test.png");
    expect(fileNameFromUrl("data:image/svg+xml,<svg/>")).toBe("image.svg");
    expect(formatFromUrl("https://x.test/a.JPEG")).toBe("JPG");
    expect(formatFromUrl("data:image/webp;base64,xx")).toBe("WEBP");
  });

  it("parses settings defensively", () => {
    expect(parseSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(
      parseSettings({
        theme: "dark",
        unit: "rem",
        remBase: 999,
        colorFormat: "cmyk",
      }),
    ).toMatchObject({
      theme: "dark",
      unit: "rem",
      remBase: 16,
      colorFormat: "hex",
    });
  });

  it("clamps the stored panel width", () => {
    expect(parseSettings({ width: 10 }).width).toBe(360);
    expect(parseSettings({ width: 5000 }).width).toBe(800);
    expect(parseSettings({ width: 512.4 }).width).toBe(512);
    expect(parseSettings({ width: "wide" }).width).toBe(460);
    expect(parseSettings({ width: Number.NaN }).width).toBe(460);
  });
});
