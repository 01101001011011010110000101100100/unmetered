/**
 * Color parsing, conversion and WCAG contrast. Pure functions, no DOM.
 * Channels: r, g, b in 0–255 (sRGB, may be fractional), a in 0–1.
 */

export interface RGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

export type ColorFormat = "hex" | "rgb" | "hsl" | "oklch";
export const COLOR_FORMATS: ColorFormat[] = ["hex", "rgb", "hsl", "oklch"];

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));
const round = (value: number, digits = 0) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

const NAMED: Record<string, string> = {
  black: "000000",
  white: "ffffff",
  red: "ff0000",
  green: "008000",
  blue: "0000ff",
  yellow: "ffff00",
  cyan: "00ffff",
  aqua: "00ffff",
  magenta: "ff00ff",
  fuchsia: "ff00ff",
  gray: "808080",
  grey: "808080",
  silver: "c0c0c0",
  maroon: "800000",
  olive: "808000",
  lime: "00ff00",
  teal: "008080",
  navy: "000080",
  purple: "800080",
  orange: "ffa500",
  pink: "ffc0cb",
  brown: "a52a2a",
  gold: "ffd700",
  indigo: "4b0082",
  violet: "ee82ee",
  coral: "ff7f50",
  salmon: "fa8072",
  tomato: "ff6347",
  crimson: "dc143c",
  khaki: "f0e68c",
  beige: "f5f5dc",
  ivory: "fffff0",
  lavender: "e6e6fa",
  turquoise: "40e0d0",
  tan: "d2b48c",
  chocolate: "d2691e",
  plum: "dda0dd",
  orchid: "da70d6",
  slategray: "708090",
  slategrey: "708090",
  steelblue: "4682b4",
  skyblue: "87ceeb",
  royalblue: "4169e1",
  dodgerblue: "1e90ff",
  seagreen: "2e8b57",
  forestgreen: "228b22",
  darkgreen: "006400",
  darkblue: "00008b",
  darkred: "8b0000",
  darkgray: "a9a9a9",
  darkgrey: "a9a9a9",
  lightgray: "d3d3d3",
  lightgrey: "d3d3d3",
  whitesmoke: "f5f5f5",
  gainsboro: "dcdcdc",
  rebeccapurple: "663399",
};

/** Parses a number with an optional % (relative to `percentOf`). */
function parseChannel(token: string, percentOf: number): number | null {
  if (token === "none") return 0;
  const percent = token.endsWith("%");
  const value = Number.parseFloat(percent ? token.slice(0, -1) : token);
  if (!Number.isFinite(value)) return null;
  return percent ? (value / 100) * percentOf : value;
}

function parseHue(token: string): number | null {
  if (token === "none") return 0;
  const match = /^(-?[\d.]+(?:e-?\d+)?)(deg|rad|grad|turn)?$/i.exec(token);
  if (!match) return null;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value)) return null;
  switch ((match[2] ?? "deg").toLowerCase()) {
    case "rad":
      return (value * 180) / Math.PI;
    case "grad":
      return value * 0.9;
    case "turn":
      return value * 360;
    default:
      return value;
  }
}

function parseAlpha(token: string | undefined): number | null {
  if (token === undefined) return 1;
  const value = parseChannel(token, 1);
  return value === null ? null : clamp(value, 0, 1);
}

/** Splits function arguments for both legacy comma and modern slash syntax. */
function splitArgs(body: string): { parts: string[]; alpha?: string } | null {
  const text = body.trim();
  if (!text) return null;
  if (text.includes(",")) {
    const parts = text.split(",").map((part) => part.trim());
    if (parts.length === 4)
      return { parts: parts.slice(0, 3), alpha: parts[3] };
    return { parts };
  }
  const [main, alpha] = text.split("/").map((part) => part.trim());
  const parts = main.split(/\s+/).filter(Boolean);
  return { parts, alpha: alpha || undefined };
}

// ---- Color space math -------------------------------------------------------

const toLinear = (c: number) =>
  c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const fromLinear = (c: number) =>
  c <= 0.0031308
    ? 12.92 * c
    : 1.055 * Math.sign(c) * Math.abs(c) ** (1 / 2.4) - 0.055;

function linearToRgba(lr: number, lg: number, lb: number, a: number): RGBA {
  return {
    r: clamp(fromLinear(lr), 0, 1) * 255,
    g: clamp(fromLinear(lg), 0, 1) * 255,
    b: clamp(fromLinear(lb), 0, 1) * 255,
    a,
  };
}

function oklabToRgba(L: number, A: number, B: number, alpha: number): RGBA {
  const l_ = L + 0.3963377774 * A + 0.2158037573 * B;
  const m_ = L - 0.1055613458 * A - 0.0638541728 * B;
  const s_ = L - 0.0894841775 * A - 1.291485548 * B;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  return linearToRgba(
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    alpha,
  );
}

export function toOklab(color: RGBA): { L: number; a: number; b: number } {
  const r = toLinear(color.r / 255);
  const g = toLinear(color.g / 255);
  const b = toLinear(color.b / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

export function toOklch(color: RGBA): { l: number; c: number; h: number } {
  const { L, a, b } = toOklab(color);
  const c = Math.hypot(a, b);
  let h = (Math.atan2(b, a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { l: L, c, h: c < 1e-4 ? 0 : h };
}

export function fromOklch(l: number, c: number, h: number, alpha = 1): RGBA {
  const rad = (h * Math.PI) / 180;
  return oklabToRgba(l, c * Math.cos(rad), c * Math.sin(rad), alpha);
}

function labToRgba(L: number, A: number, B: number, alpha: number): RGBA {
  // CIE Lab (D50) → XYZ D50 → XYZ D65 (Bradford) → linear sRGB.
  const fy = (L + 16) / 116;
  const fx = fy + A / 500;
  const fz = fy - B / 200;
  const e = 216 / 24389;
  const k = 24389 / 27;
  const xr = fx ** 3 > e ? fx ** 3 : (116 * fx - 16) / k;
  const yr = L > k * e ? fy ** 3 : L / k;
  const zr = fz ** 3 > e ? fz ** 3 : (116 * fz - 16) / k;
  const x50 = (xr * 0.3457) / 0.3585;
  const y50 = yr;
  const z50 = (zr * (1 - 0.3457 - 0.3585)) / 0.3585;
  const x =
    0.9554734527042182 * x50 -
    0.023098536874261423 * y50 +
    0.0632593086610217 * z50;
  const y =
    -0.028369706963208136 * x50 +
    1.0099954580058226 * y50 +
    0.021041398966943008 * z50;
  const z =
    0.012314001688319899 * x50 -
    0.020507696433477912 * y50 +
    1.3303659366080753 * z50;
  return linearToRgba(
    3.2409699419045226 * x - 1.537383177570094 * y - 0.4986107602930034 * z,
    -0.9692436362808796 * x + 1.8759675015077202 * y + 0.04155505740717559 * z,
    0.05563007969699366 * x - 0.20397695888897652 * y + 1.0569715142428786 * z,
    alpha,
  );
}

function p3ToRgba(r: number, g: number, b: number, alpha: number): RGBA {
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);
  // linear Display P3 → XYZ D65 → linear sRGB, combined matrix.
  return linearToRgba(
    1.2249401 * lr - 0.2249404 * lg + 0 * lb,
    -0.0420569 * lr + 1.0420571 * lg + 0 * lb,
    -0.0196376 * lr - 0.0786361 * lg + 1.0982735 * lb,
    alpha,
  );
}

function hslToRgba(h: number, s: number, l: number, alpha: number): RGBA {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp(s, 0, 1);
  const light = clamp(l, 0, 1);
  const f = (n: number) => {
    const k = (n + hue / 30) % 12;
    const a = sat * Math.min(light, 1 - light);
    return light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return { r: f(0) * 255, g: f(8) * 255, b: f(4) * 255, a: alpha };
}

function hwbToRgba(h: number, w: number, bl: number, alpha: number): RGBA {
  if (w + bl >= 1) {
    const gray = (w / (w + bl)) * 255;
    return { r: gray, g: gray, b: gray, a: alpha };
  }
  const base = hslToRgba(h, 1, 0.5, alpha);
  const scale = (c: number) => (c / 255) * (1 - w - bl) + w;
  return {
    r: scale(base.r) * 255,
    g: scale(base.g) * 255,
    b: scale(base.b) * 255,
    a: alpha,
  };
}

// ---- Parsing ----------------------------------------------------------------

/** Parses a CSS color as returned by getComputedStyle (and common authored forms). */
export function parseColor(input: string): RGBA | null {
  if (typeof input !== "string" || input.length > 200) return null;
  const text = input.trim().toLowerCase();
  if (!text) return null;
  if (text === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  if (NAMED[text]) return parseColor(`#${NAMED[text]}`);
  if (text.startsWith("#")) {
    const hex = text.slice(1);
    if (!/^[0-9a-f]+$/.test(hex)) return null;
    if (hex.length === 3 || hex.length === 4) {
      const [r, g, b, a = "f"] = hex.split("");
      return {
        r: parseInt(r + r, 16),
        g: parseInt(g + g, 16),
        b: parseInt(b + b, 16),
        a: parseInt(a + a, 16) / 255,
      };
    }
    if (hex.length === 6 || hex.length === 8) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
      };
    }
    return null;
  }
  const match = /^([a-z-]+)\((.*)\)$/s.exec(text);
  if (!match) return null;
  const [, fn, body] = match;
  const args = splitArgs(body);
  if (!args) return null;
  const alpha = parseAlpha(args.alpha);
  if (alpha === null) return null;
  const p = args.parts;

  switch (fn) {
    case "rgb":
    case "rgba": {
      if (p.length !== 3) return null;
      const [r, g, b] = p.map((part) => parseChannel(part, 255));
      if (r === null || g === null || b === null) return null;
      return {
        r: clamp(r, 0, 255),
        g: clamp(g, 0, 255),
        b: clamp(b, 0, 255),
        a: alpha,
      };
    }
    case "hsl":
    case "hsla": {
      if (p.length !== 3) return null;
      const h = parseHue(p[0]);
      const s = parseChannel(p[1].endsWith("%") ? p[1] : `${p[1]}%`, 1);
      const l = parseChannel(p[2].endsWith("%") ? p[2] : `${p[2]}%`, 1);
      if (h === null || s === null || l === null) return null;
      return hslToRgba(h, s, l, alpha);
    }
    case "hwb": {
      if (p.length !== 3) return null;
      const h = parseHue(p[0]);
      const w = parseChannel(p[1].endsWith("%") ? p[1] : `${p[1]}%`, 1);
      const bl = parseChannel(p[2].endsWith("%") ? p[2] : `${p[2]}%`, 1);
      if (h === null || w === null || bl === null) return null;
      return hwbToRgba(h, w, bl, alpha);
    }
    case "oklab": {
      if (p.length !== 3) return null;
      const L = parseChannel(p[0], 1);
      const A = parseChannel(p[1], 0.4);
      const B = parseChannel(p[2], 0.4);
      if (L === null || A === null || B === null) return null;
      return oklabToRgba(L, A, B, alpha);
    }
    case "oklch": {
      if (p.length !== 3) return null;
      const L = parseChannel(p[0], 1);
      const C = parseChannel(p[1], 0.4);
      const H = parseHue(p[2]);
      if (L === null || C === null || H === null) return null;
      return fromOklch(L, C, H, alpha);
    }
    case "lab": {
      if (p.length !== 3) return null;
      const L = parseChannel(p[0], 100);
      const A = parseChannel(p[1], 125);
      const B = parseChannel(p[2], 125);
      if (L === null || A === null || B === null) return null;
      return labToRgba(L, A, B, alpha);
    }
    case "lch": {
      if (p.length !== 3) return null;
      const L = parseChannel(p[0], 100);
      const C = parseChannel(p[1], 150);
      const H = parseHue(p[2]);
      if (L === null || C === null || H === null) return null;
      const rad = (H * Math.PI) / 180;
      return labToRgba(L, C * Math.cos(rad), C * Math.sin(rad), alpha);
    }
    case "color": {
      if (p.length !== 4) return null;
      const [space, ...rest] = p;
      const [x, y, z] = rest.map((part) => parseChannel(part, 1));
      if (x === null || y === null || z === null) return null;
      if (space === "srgb")
        return {
          r: clamp(x, 0, 1) * 255,
          g: clamp(y, 0, 1) * 255,
          b: clamp(z, 0, 1) * 255,
          a: alpha,
        };
      if (space === "srgb-linear") return linearToRgba(x, y, z, alpha);
      if (space === "display-p3") return p3ToRgba(x, y, z, alpha);
      return null;
    }
    default:
      return null;
  }
}

// ---- Formatting -------------------------------------------------------------

const hex2 = (value: number) =>
  Math.round(clamp(value, 0, 255))
    .toString(16)
    .padStart(2, "0");

export function toHex(color: RGBA, forceAlpha = false): string {
  const base = `#${hex2(color.r)}${hex2(color.g)}${hex2(color.b)}`;
  return color.a < 1 || forceAlpha ? base + hex2(color.a * 255) : base;
}

/** Stable identity used to dedupe colors (rounded RGBA). */
export function colorKey(color: RGBA): string {
  return toHex(color, true);
}

export function toRgbString(color: RGBA): string {
  const [r, g, b] = [color.r, color.g, color.b].map((c) => Math.round(c));
  return color.a < 1
    ? `rgb(${r} ${g} ${b} / ${round(color.a, 3)})`
    : `rgb(${r} ${g} ${b})`;
}

export function toHsl(color: RGBA): { h: number; s: number; l: number } {
  const r = color.r / 255;
  const g = color.g / 255;
  const b = color.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l };
}

export function toHslString(color: RGBA): string {
  const { h, s, l } = toHsl(color);
  const body = `${round(h)} ${round(s * 100)}% ${round(l * 100)}%`;
  return color.a < 1 ? `hsl(${body} / ${round(color.a, 3)})` : `hsl(${body})`;
}

export function toOklchString(color: RGBA): string {
  const { l, c, h } = toOklch(color);
  const body = `${round(l * 100, 1)}% ${round(c, 3)} ${round(h, 1)}`;
  return color.a < 1
    ? `oklch(${body} / ${round(color.a, 3)})`
    : `oklch(${body})`;
}

export function formatColor(color: RGBA, format: ColorFormat): string {
  switch (format) {
    case "rgb":
      return toRgbString(color);
    case "hsl":
      return toHslString(color);
    case "oklch":
      return toOklchString(color);
    default:
      return toHex(color);
  }
}

// ---- Contrast ---------------------------------------------------------------

/** Alpha-composites `top` over `bottom` (bottom treated as its own alpha). */
export function composite(top: RGBA, bottom: RGBA): RGBA {
  const a = top.a + bottom.a * (1 - top.a);
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const mix = (t: number, b: number) =>
    (t * top.a + b * bottom.a * (1 - top.a)) / a;
  return {
    r: mix(top.r, bottom.r),
    g: mix(top.g, bottom.g),
    b: mix(top.b, bottom.b),
    a,
  };
}

export function relativeLuminance(color: RGBA): number {
  return (
    0.2126 * toLinear(color.r / 255) +
    0.7152 * toLinear(color.g / 255) +
    0.0722 * toLinear(color.b / 255)
  );
}

const WHITE: RGBA = { r: 255, g: 255, b: 255, a: 1 };

/** WCAG 2.x contrast ratio. Translucent colors are composited first. */
export function contrastRatio(foreground: RGBA, background: RGBA): number {
  const bg = background.a < 1 ? composite(background, WHITE) : background;
  const fg = foreground.a < 1 ? composite(foreground, bg) : foreground;
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  return Math.round(ratio * 100) / 100;
}

export interface WcagResult {
  ratio: number;
  large: boolean;
  aa: boolean;
  aaa: boolean;
  level: "AAA" | "AA" | "Fail";
}

/** Large text: ≥ 24px, or ≥ 18.66px (14pt) at weight ≥ 700. */
export function isLargeText(fontSizePx: number, fontWeight: number): boolean {
  return fontSizePx >= 24 || (fontSizePx >= 18.66 && fontWeight >= 700);
}

export function wcag(ratio: number, large: boolean): WcagResult {
  const aa = ratio >= (large ? 3 : 4.5);
  const aaa = ratio >= (large ? 4.5 : 7);
  return { ratio, large, aa, aaa, level: aaa ? "AAA" : aa ? "AA" : "Fail" };
}

/**
 * Closest color (same hue/chroma in OKLCH) to `foreground` that reaches
 * `target` contrast on `background`. Tries darker and lighter, returns the
 * one with the smallest lightness change, or null if neither reaches it.
 */
export function suggestPassingColor(
  foreground: RGBA,
  background: RGBA,
  target: number,
): RGBA | null {
  if (contrastRatio(foreground, background) >= target)
    return { ...foreground, a: 1 };
  const { l, c, h } = toOklch(foreground);
  const candidates: { color: RGBA; delta: number }[] = [];
  for (const direction of [-1, 1]) {
    for (let step = 1; step <= 100; step++) {
      const nextL = l + direction * step * 0.01;
      if (nextL < 0 || nextL > 1) break;
      // Reduce chroma near the extremes to stay in gamut.
      const chroma = Math.min(c, 0.4 * Math.min(nextL, 1 - nextL) * 2);
      const color = fromOklch(nextL, chroma, h, 1);
      if (contrastRatio(color, background) >= target) {
        candidates.push({ color, delta: step });
        break;
      }
    }
  }
  candidates.sort((a, b) => a.delta - b.delta);
  return candidates[0]?.color ?? null;
}

/** Perceptual distance (Euclidean in OKLab, ~0.02 is barely noticeable). */
export function colorDistance(a: RGBA, b: RGBA): number {
  const x = toOklab(a);
  const y = toOklab(b);
  return (
    Math.hypot(x.L - y.L, x.a - y.a, x.b - y.b) + Math.abs(a.a - b.a) * 0.5
  );
}

/** A short descriptive name ("dark blue", "light gray") for variable naming. */
export function describeColor(color: RGBA): string {
  const { l, c, h } = toOklch(color);
  const tone = l < 0.3 ? "dark" : l > 0.85 ? "light" : "";
  let hue: string;
  if (c < 0.03) hue = l < 0.12 ? "black" : l > 0.97 ? "white" : "gray";
  else if (h < 20 || h >= 345) hue = "pink";
  else if (h < 45) hue = "red";
  else if (h < 70) hue = "orange";
  else if (h < 100) hue = "yellow";
  else if (h < 140) hue = "lime";
  else if (h < 175) hue = "green";
  else if (h < 210) hue = "teal";
  else if (h < 245) hue = "cyan";
  else if (h < 280) hue = "blue";
  else if (h < 310) hue = "violet";
  else hue = "purple";
  if (hue === "black" || hue === "white") return hue;
  return tone ? `${tone} ${hue}` : hue;
}

/** Sort key: grays first by lightness, then by hue. */
export function hueSortKey(color: RGBA): number {
  const { l, c, h } = toOklch(color);
  if (c < 0.03) return l;
  return 10 + Math.round(h / 15) * 10 + l;
}
