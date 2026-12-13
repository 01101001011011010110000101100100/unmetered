/** Unit conversion and small formatting helpers. */

export type Unit = "px" | "rem";

export function roundNumber(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return "0";
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

/** Converts every `<n>px` token in a value to the requested unit. */
export function convertUnits(value: string, unit: Unit, remBase = 16): string {
  if (unit === "px" || !value.includes("px")) return value;
  const base = remBase > 0 ? remBase : 16;
  return value.replace(/(-?\d*\.?\d+(?:e-?\d+)?)px\b/g, (_, n: string) => {
    const number = Number.parseFloat(n);
    if (number === 0) return "0";
    return `${roundNumber(number / base, 4)}rem`;
  });
}

/** Rounds long fractional px values ("12.3456px" → "12.35px"). */
export function tidyValue(value: string): string {
  return value.replace(
    /(-?\d+\.\d{3,})(px|em|rem|%|deg|s)?/g,
    (_, n: string, u = "") => `${roundNumber(Number.parseFloat(n), 2)}${u}`,
  );
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${roundNumber(bytes / 1024, 1)} KB`;
  return `${roundNumber(bytes / 1024 / 1024, 1)} MB`;
}

/** File-system safe name, bounded length, never empty. */
export function safeFileName(name: string, fallback = "file"): string {
  const cleaned = name
    .normalize("NFKC")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f<>:"/\\|?*\u007f]+/g, "-")
    .replace(/^[.\s-]+|[.\s]+$/g, "")
    .replace(/-{2,}/g, "-")
    .slice(0, 100);
  const reserved = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
  if (!cleaned || reserved.test(cleaned)) return fallback;
  return cleaned;
}

/** CSS custom property / identifier from free text ("Dark Blue" → "dark-blue"). */
export function slug(text: string, fallback = "item"): string {
  const value = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 40);
  return /^[a-z]/.test(value)
    ? value
    : value
      ? `${fallback}-${value}`
      : fallback;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}
