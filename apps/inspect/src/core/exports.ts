/** Palette and typography export formats. Pure functions. */
import {
  describeColor,
  formatColor,
  toHex,
  type ColorFormat,
  type RGBA,
} from "./color";
import { convertUnits, roundNumber, slug, type Unit } from "./format";

export interface PaletteEntry {
  color: RGBA;
  count: number;
  categories: string[];
}

export type PaletteFormat =
  | "css"
  | "scss"
  | "tailwind"
  | "json"
  | "ase"
  | "gpl";

export const PALETTE_FORMATS: {
  id: PaletteFormat;
  label: string;
  ext: string;
  mime: string;
}[] = [
  { id: "css", label: "CSS variables", ext: "css", mime: "text/css" },
  { id: "scss", label: "SCSS variables", ext: "scss", mime: "text/x-scss" },
  { id: "tailwind", label: "Tailwind @theme", ext: "css", mime: "text/css" },
  { id: "json", label: "JSON", ext: "json", mime: "application/json" },
  {
    id: "ase",
    label: "Adobe Swatch Exchange (.ase)",
    ext: "ase",
    mime: "application/octet-stream",
  },
  {
    id: "gpl",
    label: "GIMP / Inkscape palette (.gpl)",
    ext: "gpl",
    mime: "text/plain",
  },
];

/** Unique, readable names: "dark-blue", "dark-blue-2", … */
export function paletteNames(entries: PaletteEntry[]): string[] {
  const used = new Map<string, number>();
  return entries.map((entry) => {
    const base = slug(describeColor(entry.color), "color");
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    return n === 1 ? base : `${base}-${n}`;
  });
}

export function exportPaletteText(
  entries: PaletteEntry[],
  format: Exclude<PaletteFormat, "ase">,
  colorFormat: ColorFormat = "hex",
  source = "",
): string {
  const names = paletteNames(entries);
  const value = (c: RGBA) => formatColor(c, colorFormat);
  const header = source
    ? `Colors from ${source.replace(/\*\//g, "* /")}`
    : "Colors";
  switch (format) {
    case "css":
      return `/* ${header} */\n:root {\n${entries
        .map((e, i) => `  --${names[i]}: ${value(e.color)};`)
        .join("\n")}\n}\n`;
    case "scss":
      return `// ${header.replace(/\n/g, " ")}\n${entries.map((e, i) => `$${names[i]}: ${value(e.color)};`).join("\n")}\n`;
    case "tailwind":
      return `/* ${header} */\n@theme {\n${entries
        .map((e, i) => `  --color-${names[i]}: ${value(e.color)};`)
        .join("\n")}\n}\n`;
    case "json":
      return `${JSON.stringify(
        {
          source: source || undefined,
          colors: entries.map((e, i) => ({
            name: names[i],
            hex: toHex(e.color),
            rgb: formatColor(e.color, "rgb"),
            hsl: formatColor(e.color, "hsl"),
            oklch: formatColor(e.color, "oklch"),
            alpha: Math.round(e.color.a * 1000) / 1000,
            usage: e.count,
            categories: e.categories,
          })),
        },
        null,
        2,
      )}\n`;
    case "gpl":
      return `GIMP Palette\nName: ${header.replace(/[\r\n]/g, " ").slice(0, 80)}\nColumns: 8\n#\n${entries
        .map((e, i) => {
          const [r, g, b] = [e.color.r, e.color.g, e.color.b].map((c) =>
            String(Math.round(c)).padStart(3, " "),
          );
          return `${r} ${g} ${b}\t${names[i]}`;
        })
        .join("\n")}\n`;
  }
}

/** Adobe Swatch Exchange v1.0 (RGB float swatches, big-endian). */
export function exportAse(entries: PaletteEntry[]): Uint8Array {
  const names = paletteNames(entries);
  const blocks = entries.map((entry, i) => {
    const name = names[i].slice(0, 60);
    const nameLength = name.length + 1; // UTF-16 units incl. terminator
    const blockLength = 2 + nameLength * 2 + 4 + 12 + 2;
    const buffer = new DataView(new ArrayBuffer(6 + blockLength));
    let o = 0;
    buffer.setUint16(o, 0x0001);
    o += 2;
    buffer.setUint32(o, blockLength);
    o += 4;
    buffer.setUint16(o, nameLength);
    o += 2;
    for (let c = 0; c < name.length; c++, o += 2)
      buffer.setUint16(o, name.charCodeAt(c));
    buffer.setUint16(o, 0);
    o += 2;
    for (const ch of "RGB ") buffer.setUint8(o++, ch.charCodeAt(0));
    buffer.setFloat32(o, entry.color.r / 255);
    buffer.setFloat32(o + 4, entry.color.g / 255);
    buffer.setFloat32(o + 8, entry.color.b / 255);
    o += 12;
    buffer.setUint16(o, 2); // normal (not global/spot)
    return new Uint8Array(buffer.buffer);
  });
  const header = new DataView(new ArrayBuffer(12));
  "ASEF".split("").forEach((ch, i) => header.setUint8(i, ch.charCodeAt(0)));
  header.setUint16(4, 1);
  header.setUint16(6, 0);
  header.setUint32(8, blocks.length);
  const total = 12 + blocks.reduce((sum, b) => sum + b.length, 0);
  const out = new Uint8Array(total);
  out.set(new Uint8Array(header.buffer), 0);
  let offset = 12;
  for (const block of blocks) {
    out.set(block, offset);
    offset += block.length;
  }
  return out;
}

// ---- Typography -------------------------------------------------------------

export interface TextStyleExport {
  role: string;
  family: string;
  size: number;
  weight: number;
  lineHeight: string;
  letterSpacing: string;
  italic: boolean;
  transform: string;
  color: RGBA;
  count: number;
}

export function exportTypography(
  styles: TextStyleExport[],
  format: "css" | "json",
  unit: Unit = "px",
  remBase = 16,
): string {
  const used = new Map<string, number>();
  const names = styles.map((s) => {
    const base = slug(
      `${s.role}-${roundNumber(s.size, 1).replace(".", "_")}`,
      "text",
    );
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    return n === 1 ? base : `${base}-${n}`;
  });
  if (format === "json")
    return `${JSON.stringify(
      styles.map((s, i) => ({
        name: names[i],
        role: s.role,
        fontFamily: s.family,
        fontSize: convertUnits(`${roundNumber(s.size)}px`, unit, remBase),
        fontWeight: s.weight,
        lineHeight: convertUnits(s.lineHeight, unit, remBase),
        letterSpacing: convertUnits(s.letterSpacing, unit, remBase),
        fontStyle: s.italic ? "italic" : "normal",
        textTransform: s.transform,
        color: toHex(s.color),
        usage: s.count,
      })),
      null,
      2,
    )}\n`;
  return styles
    .map((s, i) => {
      const lines = [
        `  font-family: ${s.family};`,
        `  font-size: ${convertUnits(`${roundNumber(s.size)}px`, unit, remBase)};`,
        `  font-weight: ${s.weight};`,
        s.lineHeight !== "normal"
          ? `  line-height: ${convertUnits(s.lineHeight, unit, remBase)};`
          : "",
        s.letterSpacing !== "normal" && s.letterSpacing !== "0px"
          ? `  letter-spacing: ${convertUnits(s.letterSpacing, unit, remBase)};`
          : "",
        s.italic ? "  font-style: italic;" : "",
        s.transform !== "none" ? `  text-transform: ${s.transform};` : "",
        `  color: ${toHex(s.color)};`,
      ].filter(Boolean);
      return `/* ${s.count}× ${s.role} */\n.${names[i]} {\n${lines.join("\n")}\n}`;
    })
    .join("\n\n")
    .concat("\n");
}
