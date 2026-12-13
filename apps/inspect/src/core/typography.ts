/** Groups sampled text styles into unique styles with roles. Pure. */
import { colorKey, parseColor, type RGBA } from "./color";
import { primaryFamily, px } from "./values";

export type TextRole =
  | "Heading"
  | "Body"
  | "Link"
  | "Button"
  | "Label"
  | "Caption"
  | "Code";

export interface TextSample {
  tag: string;
  role?: string | null;
  fontFamily: string;
  fontSize: string;
  fontWeight: string;
  lineHeight: string;
  letterSpacing: string;
  fontStyle: string;
  textTransform: string;
  color: string;
  id: number;
}

export interface TextStyle {
  key: string;
  role: TextRole;
  family: string;
  stack: string;
  size: number;
  weight: number;
  lineHeight: string;
  letterSpacing: string;
  italic: boolean;
  transform: string;
  color: RGBA;
  count: number;
  /** Element ids (capped). */
  ids: number[];
  tags: string[];
}

export const MAX_IDS_PER_GROUP = 200;

export function classifyRole(
  tag: string,
  role: string | null | undefined,
  sizePx: number,
): TextRole {
  const t = tag.toLowerCase();
  if (/^h[1-6]$/.test(t) || role === "heading") return "Heading";
  if (t === "a" || role === "link") return "Link";
  if (t === "button" || role === "button" || t === "summary") return "Button";
  if (["code", "pre", "kbd", "samp"].includes(t)) return "Code";
  if (["label", "legend", "th", "dt"].includes(t)) return "Label";
  if (
    ["small", "figcaption", "caption", "sup", "sub", "time"].includes(t) ||
    sizePx < 13
  )
    return "Caption";
  return "Body";
}

const ROLE_ORDER: TextRole[] = [
  "Heading",
  "Body",
  "Link",
  "Button",
  "Label",
  "Caption",
  "Code",
];

export function groupTextStyles(samples: Iterable<TextSample>): TextStyle[] {
  const groups = new Map<string, TextStyle>();
  for (const sample of samples) {
    const size = px(sample.fontSize) ?? 16;
    const weight = Number.parseInt(sample.fontWeight, 10) || 400;
    const color = parseColor(sample.color) ?? { r: 0, g: 0, b: 0, a: 1 };
    const role = classifyRole(sample.tag, sample.role, size);
    const italic =
      sample.fontStyle === "italic" || sample.fontStyle.startsWith("oblique");
    const key = [
      role,
      sample.fontFamily,
      Math.round(size * 100) / 100,
      weight,
      sample.lineHeight,
      sample.letterSpacing,
      italic ? "i" : "",
      sample.textTransform,
      colorKey(color),
    ].join("|");
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        role,
        family: primaryFamily(sample.fontFamily) || sample.fontFamily,
        stack: sample.fontFamily,
        size,
        weight,
        lineHeight: sample.lineHeight,
        letterSpacing: sample.letterSpacing,
        italic,
        transform: sample.textTransform,
        color,
        count: 0,
        ids: [],
        tags: [],
      };
      groups.set(key, group);
    }
    group.count++;
    if (group.ids.length < MAX_IDS_PER_GROUP) group.ids.push(sample.id);
    const tag = sample.tag.toLowerCase();
    if (group.tags.length < 6 && !group.tags.includes(tag))
      group.tags.push(tag);
  }
  return [...groups.values()].sort(
    (a, b) =>
      ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) ||
      b.size - a.size ||
      b.weight - a.weight ||
      b.count - a.count,
  );
}

export interface FamilySummary {
  family: string;
  weights: number[];
  count: number;
  italic: boolean;
}

export function summarizeFamilies(styles: TextStyle[]): FamilySummary[] {
  const map = new Map<string, FamilySummary>();
  for (const style of styles) {
    const entry = map.get(style.family) ?? {
      family: style.family,
      weights: [],
      count: 0,
      italic: false,
    };
    entry.count += style.count;
    if (!entry.weights.includes(style.weight)) entry.weights.push(style.weight);
    entry.italic ||= style.italic;
    map.set(style.family, entry);
  }
  return [...map.values()]
    .map((entry) => ({
      ...entry,
      weights: entry.weights.sort((a, b) => a - b),
    }))
    .sort((a, b) => b.count - a.count);
}
