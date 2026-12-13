/** Parsing helpers for computed CSS values. Pure, bounded, no DOM. */

const MAX_VALUE = 20_000;

/** Splits on `separator` at parenthesis depth 0, ignoring quoted strings. */
export function splitTopLevel(value: string, separator = ","): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  const text = value.slice(0, MAX_VALUE);
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0 && ch === separator) {
      out.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  const last = text.slice(start).trim();
  if (last) out.push(last);
  return out;
}

/** Splits on whitespace at depth 0 (for shadow / transition parts). */
export function splitSpaces(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of value.slice(0, MAX_VALUE)) {
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (depth === 0 && /\s/.test(ch)) {
      if (current) out.push(current);
      current = "";
    } else current += ch;
  }
  if (current) out.push(current);
  return out;
}

const COLOR_FUNCTION = /\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/gi;

/** Finds color tokens (functions and hex) inside a computed value. */
export function extractColorTokens(value: string): string[] {
  const text = value.slice(0, MAX_VALUE);
  const out: string[] = [];
  COLOR_FUNCTION.lastIndex = 0;
  let match: RegExpExecArray | null;
  const covered: [number, number][] = [];
  while ((match = COLOR_FUNCTION.exec(text))) {
    // Skip function names that are part of a longer identifier (e.g. "xcolor(").
    const before = text[match.index - 1];
    if (before && /[\w-]/.test(before)) continue;
    let depth = 0;
    let end = -1;
    for (let i = match.index + match[1].length; i < text.length; i++) {
      if (text[i] === "(") depth++;
      else if (text[i] === ")" && --depth === 0) {
        end = i + 1;
        break;
      }
    }
    if (end < 0) break;
    out.push(text.slice(match.index, end));
    covered.push([match.index, end]);
    COLOR_FUNCTION.lastIndex = end;
  }
  const hex = /#[0-9a-f]{3,8}\b/gi;
  while ((match = hex.exec(text))) {
    const at = match.index;
    if (covered.some(([s, e]) => at >= s && at < e)) continue;
    if ([3, 4, 6, 8].includes(match[0].length - 1)) out.push(match[0]);
  }
  return out;
}

export interface Shadow {
  inset: boolean;
  x: string;
  y: string;
  blur: string;
  spread: string;
  color: string;
  raw: string;
}

/** Parses box-shadow / text-shadow computed values. */
export function parseShadows(value: string): Shadow[] {
  if (!value || value === "none") return [];
  return splitTopLevel(value).map((raw) => {
    const parts = splitSpaces(raw);
    let inset = false;
    let color = "";
    const lengths: string[] = [];
    for (const part of parts) {
      if (part === "inset") inset = true;
      else if (/^-?[\d.]/.test(part)) lengths.push(part);
      else color = part;
    }
    return {
      inset,
      x: lengths[0] ?? "0px",
      y: lengths[1] ?? "0px",
      blur: lengths[2] ?? "0px",
      spread: lengths[3] ?? "0px",
      color,
      raw,
    };
  });
}

/** Gradient layers of a background-image value. */
export function extractGradients(value: string): string[] {
  if (!value || value === "none") return [];
  return splitTopLevel(value).filter((layer) =>
    /^(repeating-)?(linear|radial|conic)-gradient\(/i.test(layer),
  );
}

/** URLs referenced by url(...) in a value (background-image, mask, content). */
export function extractUrls(value: string): string[] {
  if (!value || value === "none") return [];
  const out: string[] = [];
  const re =
    /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)\s]*))\s*\)/gi;
  let match: RegExpExecArray | null;
  const text = value.slice(0, MAX_VALUE * 50);
  while ((match = re.exec(text))) {
    const url = (match[1] ?? match[2] ?? match[3] ?? "").replace(
      /\\(.)/g,
      "$1",
    );
    if (url) out.push(url);
  }
  return out;
}

/** "16px" → 16; non-pixel or invalid values → null. */
export function px(value: string | undefined): number | null {
  if (!value) return null;
  const match = /^(-?[\d.]+(?:e-?\d+)?)px$/.exec(value.trim());
  if (!match) return null;
  const n = Number.parseFloat(match[1]);
  return Number.isFinite(n) ? n : null;
}

/** First family of a font-family stack, unquoted. */
export function primaryFamily(stack: string): string {
  const first = splitTopLevel(stack)[0] ?? "";
  return first.replace(/^["']|["']$/g, "").trim();
}

/** Font-family stack as a list of unquoted names. */
export function familyList(stack: string): string[] {
  return splitTopLevel(stack)
    .map((family) => family.replace(/^["']|["']$/g, "").trim())
    .filter(Boolean)
    .slice(0, 20);
}

const WEIGHT_NAMES: Record<number, string> = {
  100: "Thin",
  200: "Extra Light",
  300: "Light",
  400: "Regular",
  500: "Medium",
  600: "Semibold",
  700: "Bold",
  800: "Extra Bold",
  900: "Black",
};

export function weightName(weight: number): string {
  const nearest = Math.min(9, Math.max(1, Math.round(weight / 100))) * 100;
  return WEIGHT_NAMES[nearest];
}
