/**
 * Turns a computed-style snapshot into copyable code. A curated property list
 * keeps output readable: values equal to the CSS initial value are dropped.
 */
import { parseColor, toHex, formatColor, type ColorFormat } from "./color";
import { convertUnits, tidyValue, type Unit } from "./format";
import { extractColorTokens } from "./values";

export type Snapshot = Record<string, string>;
export type CodeFormat = "css" | "tailwind" | "react";

/** Properties read from getComputedStyle, grouped for display. */
export const PROPERTY_GROUPS = {
  layout: [
    "display",
    "position",
    "top",
    "right",
    "bottom",
    "left",
    "z-index",
    "float",
    "box-sizing",
    "width",
    "height",
    "min-width",
    "max-width",
    "min-height",
    "max-height",
    "aspect-ratio",
    "overflow-x",
    "overflow-y",
  ],
  flex: [
    "flex-direction",
    "flex-wrap",
    "justify-content",
    "align-items",
    "align-content",
    "align-self",
    "justify-items",
    "justify-self",
    "place-items",
    "gap",
    "row-gap",
    "column-gap",
    "flex-grow",
    "flex-shrink",
    "flex-basis",
    "order",
    "grid-template-columns",
    "grid-template-rows",
    "grid-auto-flow",
    "grid-column",
    "grid-row",
  ],
  spacing: [
    "margin-top",
    "margin-right",
    "margin-bottom",
    "margin-left",
    "padding-top",
    "padding-right",
    "padding-bottom",
    "padding-left",
  ],
  typography: [
    "font-family",
    "font-size",
    "font-weight",
    "font-style",
    "line-height",
    "letter-spacing",
    "text-align",
    "text-transform",
    "text-decoration-line",
    "text-decoration-color",
    "white-space",
    "word-break",
    "text-overflow",
    "font-variant-numeric",
    "font-feature-settings",
    "color",
  ],
  background: [
    "background-color",
    "background-image",
    "background-size",
    "background-position",
    "background-repeat",
    "background-clip",
  ],
  border: [
    "border-top-width",
    "border-right-width",
    "border-bottom-width",
    "border-left-width",
    "border-top-style",
    "border-right-style",
    "border-bottom-style",
    "border-left-style",
    "border-top-color",
    "border-right-color",
    "border-bottom-color",
    "border-left-color",
    "border-top-left-radius",
    "border-top-right-radius",
    "border-bottom-right-radius",
    "border-bottom-left-radius",
    "outline-width",
    "outline-style",
    "outline-color",
    "outline-offset",
  ],
  effects: [
    "box-shadow",
    "text-shadow",
    "opacity",
    "transform",
    "filter",
    "backdrop-filter",
    "mix-blend-mode",
    "transition",
    "animation-name",
    "cursor",
    "pointer-events",
    "visibility",
    "object-fit",
    "object-position",
    "fill",
    "stroke",
    "stroke-width",
  ],
} as const;

export const ALL_PROPERTIES: string[] = Object.values(PROPERTY_GROUPS).flat();

/** Values treated as "not set" for each property (computed forms). */
const INITIAL: Record<string, string[]> = {
  position: ["static"],
  top: ["auto"],
  right: ["auto"],
  bottom: ["auto"],
  left: ["auto"],
  "z-index": ["auto"],
  float: ["none"],
  "box-sizing": ["content-box"],
  "min-width": ["auto", "0px"],
  "max-width": ["none"],
  "min-height": ["auto", "0px"],
  "max-height": ["none"],
  "aspect-ratio": ["auto"],
  "overflow-x": ["visible"],
  "overflow-y": ["visible"],
  "flex-direction": ["row"],
  "flex-wrap": ["nowrap"],
  "justify-content": ["normal"],
  "align-items": ["normal"],
  "align-content": ["normal"],
  "align-self": ["auto"],
  "justify-items": ["normal", "legacy"],
  "justify-self": ["auto"],
  "place-items": ["normal", "normal legacy"],
  gap: ["normal"],
  "row-gap": ["normal"],
  "column-gap": ["normal"],
  "flex-grow": ["0"],
  "flex-shrink": ["1"],
  "flex-basis": ["auto"],
  order: ["0"],
  "grid-template-columns": ["none"],
  "grid-template-rows": ["none"],
  "grid-auto-flow": ["row"],
  "grid-column": ["auto", "auto / auto"],
  "grid-row": ["auto", "auto / auto"],
  "font-style": ["normal"],
  "line-height": ["normal"],
  "letter-spacing": ["normal", "0px"],
  "text-align": ["start", "left"],
  "text-transform": ["none"],
  "text-decoration-line": ["none"],
  "white-space": ["normal"],
  "word-break": ["normal"],
  "text-overflow": ["clip"],
  "font-variant-numeric": ["normal"],
  "font-feature-settings": ["normal"],
  "background-color": ["rgba(0, 0, 0, 0)", "transparent"],
  "background-image": ["none"],
  "background-size": ["auto", "auto auto"],
  "background-position": ["0% 0%"],
  "background-repeat": ["repeat"],
  "background-clip": ["border-box"],
  "outline-style": ["none"],
  "outline-offset": ["0px"],
  "box-shadow": ["none"],
  "text-shadow": ["none"],
  opacity: ["1"],
  transform: ["none"],
  filter: ["none"],
  "backdrop-filter": ["none"],
  "mix-blend-mode": ["normal"],
  transition: ["all", "all 0s ease 0s", "none 0s ease 0s", "all 0s"],
  "animation-name": ["none"],
  cursor: ["auto"],
  "pointer-events": ["auto"],
  visibility: ["visible"],
  "object-fit": ["fill"],
  "object-position": ["50% 50%"],
  fill: ["rgb(0, 0, 0)"],
  stroke: ["none"],
  "stroke-width": ["1px"],
};

const INLINE_TAGS = new Set(
  "a abbr b bdi bdo br cite code data dfn em i kbd mark q s samp small span strong sub sup time u var img svg button input select textarea label picture video canvas iframe".split(
    " ",
  ),
);

function isDefault(
  property: string,
  value: string,
  snap: Snapshot,
  tag: string,
) {
  if (!value) return true;
  if (property === "display")
    return value === (INLINE_TAGS.has(tag) ? "inline" : "block");
  if (
    property.startsWith("flex-") ||
    property === "order" ||
    property.startsWith("grid-")
  ) {
    // Only meaningful inside/for flex and grid containers.
    const display = snap.display ?? "";
    const parentDisplay = snap["--parent-display"] ?? "";
    const container = /flex|grid/.test(display);
    const item = /flex|grid/.test(parentDisplay);
    const containerProps = [
      "flex-direction",
      "flex-wrap",
      "grid-template-columns",
      "grid-template-rows",
      "grid-auto-flow",
    ];
    if (containerProps.includes(property) ? !container : !item) return true;
  }
  if (
    [
      "gap",
      "row-gap",
      "column-gap",
      "justify-content",
      "align-items",
      "align-content",
      "justify-items",
      "place-items",
    ].includes(property)
  ) {
    if (!/flex|grid/.test(snap.display ?? "")) return true;
  }
  if (property.startsWith("border-") && !property.endsWith("radius")) {
    const side = /border-(top|right|bottom|left)-/.exec(property)?.[1];
    if (side) {
      const width = snap[`border-${side}-width`];
      const style = snap[`border-${side}-style`];
      if (!width || width === "0px" || style === "none") return true;
    }
  }
  if (property.endsWith("radius")) return value === "0px";
  if (property.startsWith("outline-") && property !== "outline-style")
    return snap["outline-style"] === "none" || !snap["outline-style"];
  if (property.startsWith("margin-") || property.startsWith("padding-"))
    return value === "0px";
  if (property === "text-decoration-color")
    return snap["text-decoration-line"] === "none";
  if (property.startsWith("stroke") || property === "fill") {
    if (
      ![
        "svg",
        "path",
        "circle",
        "rect",
        "line",
        "polyline",
        "polygon",
        "ellipse",
        "g",
        "use",
        "text",
      ].includes(tag)
    )
      return true;
  }
  if (
    ["top", "right", "bottom", "left"].includes(property) &&
    snap.position === "static"
  )
    return true;
  if (property === "z-index" && snap.position === "static") return true;
  if (
    ["object-fit", "object-position"].includes(property) &&
    !["img", "video", "picture"].includes(tag)
  )
    return true;
  return INITIAL[property]?.includes(value) ?? false;
}

export interface Declaration {
  property: string;
  value: string;
}

export interface CodeOptions {
  unit: Unit;
  remBase: number;
  colorFormat: ColorFormat;
  /** Include width/height (off for text-like inline elements by default). */
  includeSize?: boolean;
}

function formatColorsIn(value: string, format: ColorFormat): string {
  if (format === "rgb") return value;
  let out = value;
  for (const token of extractColorTokens(value)) {
    const color = parseColor(token);
    if (color) out = out.split(token).join(formatColor(color, format));
  }
  return out;
}

/** Collapses four sides into the shortest shorthand. */
function collapseSides(values: [string, string, string, string]): string {
  const [t, r, b, l] = values;
  if (t === r && r === b && b === l) return t;
  if (t === b && r === l) return `${t} ${r}`;
  if (r === l) return `${t} ${r} ${b}`;
  return `${t} ${r} ${b} ${l}`;
}

/** Meaningful declarations with shorthands, in a stable reading order. */
export function buildDeclarations(
  snap: Snapshot,
  tag: string,
  options: CodeOptions,
): Declaration[] {
  const lower = tag.toLowerCase();
  const out: Declaration[] = [];
  const done = new Set<string>();
  const v = (value: string) =>
    formatColorsIn(
      convertUnits(tidyValue(value), options.unit, options.remBase),
      options.colorFormat,
    );
  const push = (property: string, value: string) =>
    out.push({ property, value: v(value) });

  for (const property of ALL_PROPERTIES) {
    if (done.has(property)) continue;
    const value = snap[property];
    if (value === undefined) continue;

    if (property === "width" || property === "height") {
      const auto = snap.display === "inline";
      if (options.includeSize !== false && !auto && value !== "auto")
        push(property, value);
      continue;
    }

    const sides = /^(margin|padding)-top$/.exec(property);
    if (sides) {
      const kind = sides[1];
      const values = ["top", "right", "bottom", "left"].map(
        (s) => snap[`${kind}-${s}`] ?? "0px",
      ) as [string, string, string, string];
      ["top", "right", "bottom", "left"].forEach((s) =>
        done.add(`${kind}-${s}`),
      );
      if (values.some((x) => x !== "0px")) push(kind, collapseSides(values));
      continue;
    }

    if (property === "border-top-width") {
      const sidesList = ["top", "right", "bottom", "left"];
      for (const s of sidesList)
        for (const part of ["width", "style", "color"])
          done.add(`border-${s}-${part}`);
      const shorthand = sidesList.map((s) => {
        const width = snap[`border-${s}-width`] ?? "0px";
        const style = snap[`border-${s}-style`] ?? "none";
        const color = snap[`border-${s}-color`] ?? "";
        return width === "0px" || style === "none"
          ? ""
          : `${width} ${style} ${color}`.trim();
      });
      if (shorthand.every((x) => x === shorthand[0])) {
        if (shorthand[0]) push("border", shorthand[0]);
      } else {
        sidesList.forEach(
          (s, i) => shorthand[i] && push(`border-${s}`, shorthand[i]),
        );
      }
      continue;
    }

    if (property === "border-top-left-radius") {
      const corners = ["top-left", "top-right", "bottom-right", "bottom-left"];
      corners.forEach((c) => done.add(`border-${c}-radius`));
      const values = corners.map(
        (c) => snap[`border-${c}-radius`] ?? "0px",
      ) as [string, string, string, string];
      if (values.some((x) => x !== "0px"))
        push("border-radius", collapseSides(values));
      continue;
    }

    if (property === "outline-width") {
      ["outline-width", "outline-style", "outline-color"].forEach((p) =>
        done.add(p),
      );
      if (snap["outline-style"] && snap["outline-style"] !== "none")
        push(
          "outline",
          `${snap["outline-width"]} ${snap["outline-style"]} ${snap["outline-color"]}`,
        );
      continue;
    }

    if (property === "overflow-x") {
      done.add("overflow-y");
      const x = snap["overflow-x"];
      const y = snap["overflow-y"];
      if (x === y) {
        if (x && x !== "visible") push("overflow", x);
      } else {
        if (x !== "visible") push("overflow-x", x);
        if (y !== "visible") push("overflow-y", y);
      }
      continue;
    }

    if (isDefault(property, value, snap, lower)) continue;
    push(property, value);
  }
  return out;
}

export function toCss(
  declarations: Declaration[],
  selector = ".element",
): string {
  if (declarations.length === 0) return `${selector} {\n}`;
  return `${selector} {\n${declarations.map((d) => `  ${d.property}: ${d.value};`).join("\n")}\n}`;
}

const camel = (property: string) =>
  property.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

export function toReactStyle(declarations: Declaration[]): string {
  if (declarations.length === 0) return "const style = {};";
  // Unitless numbers (opacity, z-index, font-weight…) stay numeric.
  const lines = declarations.map((d) => {
    const value = /^-?\d+(\.\d+)?$/.test(d.value)
      ? d.value
      : JSON.stringify(d.value);
    return `  ${camel(d.property)}: ${value},`;
  });
  return `const style = {\n${lines.join("\n")}\n};`;
}

// ---- Tailwind (best effort, v4 class names, arbitrary values as fallback) ----

const SPACING_PREFIX: Record<string, string> = {
  margin: "m",
  padding: "p",
  gap: "gap",
  "row-gap": "gap-y",
  "column-gap": "gap-x",
  width: "w",
  height: "h",
  "min-width": "min-w",
  "max-width": "max-w",
  "min-height": "min-h",
  "max-height": "max-h",
  top: "top",
  right: "right",
  bottom: "bottom",
  left: "left",
};

const arbitrary = (value: string) => `[${value.replace(/\s+/g, "_")}]`;

function spacing(prefix: string, value: string): string {
  const match = /^(-?)([\d.]+)px$/.exec(value);
  if (value === "0px" || value === "0") return `${prefix}-0`;
  if (value === "auto") return `${prefix}-auto`;
  if (value === "100%") return `${prefix}-full`;
  if (match) {
    const n = Number.parseFloat(match[2]) / 4;
    if (Number.isInteger(n * 2) && n <= 96) return `${match[1]}${prefix}-${n}`;
  }
  return `${prefix}-${arbitrary(value)}`;
}

function sideClasses(prefix: string, value: string): string[] {
  const parts = value.split(/\s+/);
  const [t, r = t, b = t, l = r] = parts;
  if (t === r && t === b && t === l) return [spacing(prefix, t)];
  if (t === b && r === l)
    return [spacing(`${prefix}y`, t), spacing(`${prefix}x`, r)];
  return [
    spacing(`${prefix}t`, t),
    spacing(`${prefix}r`, r),
    spacing(`${prefix}b`, b),
    spacing(`${prefix}l`, l),
  ];
}

const FONT_SIZES: Record<string, string> = {
  "12px": "xs",
  "14px": "sm",
  "16px": "base",
  "18px": "lg",
  "20px": "xl",
  "24px": "2xl",
  "30px": "3xl",
  "36px": "4xl",
  "48px": "5xl",
  "60px": "6xl",
  "72px": "7xl",
  "96px": "8xl",
  "128px": "9xl",
};
const WEIGHTS: Record<string, string> = {
  "100": "thin",
  "200": "extralight",
  "300": "light",
  "400": "normal",
  "500": "medium",
  "600": "semibold",
  "700": "bold",
  "800": "extrabold",
  "900": "black",
};
const RADII: Record<string, string> = {
  "2px": "rounded-xs",
  "4px": "rounded-sm",
  "6px": "rounded-md",
  "8px": "rounded-lg",
  "12px": "rounded-xl",
  "16px": "rounded-2xl",
  "24px": "rounded-3xl",
  "32px": "rounded-4xl",
};
const KEYWORDS: Record<string, Record<string, string>> = {
  display: {
    block: "block",
    "inline-block": "inline-block",
    inline: "inline",
    flex: "flex",
    "inline-flex": "inline-flex",
    grid: "grid",
    "inline-grid": "inline-grid",
    none: "hidden",
    contents: "contents",
    table: "table",
  },
  position: {
    relative: "relative",
    absolute: "absolute",
    fixed: "fixed",
    sticky: "sticky",
  },
  "flex-direction": {
    column: "flex-col",
    "row-reverse": "flex-row-reverse",
    "column-reverse": "flex-col-reverse",
    row: "flex-row",
  },
  "flex-wrap": { wrap: "flex-wrap", "wrap-reverse": "flex-wrap-reverse" },
  "justify-content": {
    "flex-start": "justify-start",
    start: "justify-start",
    center: "justify-center",
    "flex-end": "justify-end",
    end: "justify-end",
    "space-between": "justify-between",
    "space-around": "justify-around",
    "space-evenly": "justify-evenly",
  },
  "align-items": {
    "flex-start": "items-start",
    start: "items-start",
    center: "items-center",
    "flex-end": "items-end",
    end: "items-end",
    baseline: "items-baseline",
    stretch: "items-stretch",
  },
  "text-align": {
    center: "text-center",
    right: "text-right",
    justify: "text-justify",
    end: "text-end",
    left: "text-left",
  },
  "text-transform": {
    uppercase: "uppercase",
    lowercase: "lowercase",
    capitalize: "capitalize",
  },
  "font-style": { italic: "italic" },
  "white-space": {
    nowrap: "whitespace-nowrap",
    pre: "whitespace-pre",
    "pre-wrap": "whitespace-pre-wrap",
    "pre-line": "whitespace-pre-line",
  },
  "text-decoration-line": {
    underline: "underline",
    "line-through": "line-through",
    overline: "overline",
  },
  overflow: {
    hidden: "overflow-hidden",
    auto: "overflow-auto",
    scroll: "overflow-scroll",
    clip: "overflow-clip",
  },
  "box-sizing": { "border-box": "box-border" },
  cursor: {
    pointer: "cursor-pointer",
    default: "cursor-default",
    "not-allowed": "cursor-not-allowed",
    text: "cursor-text",
  },
  "pointer-events": { none: "pointer-events-none" },
  "object-fit": {
    cover: "object-cover",
    contain: "object-contain",
    none: "object-none",
  },
  "text-overflow": { ellipsis: "text-ellipsis" },
};

function colorClass(prefix: string, value: string): string {
  const color = parseColor(value);
  if (!color) return `${prefix}-${arbitrary(value)}`;
  if (color.a === 0) return `${prefix}-transparent`;
  const hex = toHex(color);
  if (hex === "#000000") return `${prefix}-black`;
  if (hex === "#ffffff") return `${prefix}-white`;
  return `${prefix}-[${hex}]`;
}

/** Best-effort Tailwind v4 utilities for the given declarations (px units expected). */
export function toTailwind(declarations: Declaration[]): string {
  const classes: string[] = [];
  for (const { property, value } of declarations) {
    const keyword = KEYWORDS[property]?.[value];
    if (keyword) {
      classes.push(keyword);
      continue;
    }
    if (property === "margin") classes.push(...sideClasses("m", value));
    else if (property === "padding") classes.push(...sideClasses("p", value));
    else if (SPACING_PREFIX[property])
      classes.push(spacing(SPACING_PREFIX[property], value));
    else if (property === "font-size")
      classes.push(
        FONT_SIZES[value]
          ? `text-${FONT_SIZES[value]}`
          : `text-${arbitrary(value)}`,
      );
    else if (property === "font-weight")
      classes.push(
        WEIGHTS[value] ? `font-${WEIGHTS[value]}` : `font-${arbitrary(value)}`,
      );
    else if (property === "font-family")
      classes.push(`font-${arbitrary(value.replace(/"/g, "'"))}`);
    else if (property === "line-height")
      classes.push(`leading-${arbitrary(value)}`);
    else if (property === "letter-spacing")
      classes.push(`tracking-${arbitrary(value)}`);
    else if (property === "color") classes.push(colorClass("text", value));
    else if (property === "background-color")
      classes.push(colorClass("bg", value));
    else if (property === "border-radius")
      classes.push(
        value === "9999px" || /^\d{4,}px$/.test(value)
          ? "rounded-full"
          : (RADII[value] ?? `rounded-${arbitrary(value)}`),
      );
    else if (property === "border") {
      const [width, style, ...color] = value.split(" ");
      classes.push(width === "1px" ? "border" : `border-${arbitrary(width)}`);
      if (style && style !== "solid") classes.push(`border-${style}`);
      if (color.length) classes.push(colorClass("border", color.join(" ")));
    } else if (property === "opacity")
      classes.push(`opacity-${Math.round(Number.parseFloat(value) * 100)}`);
    else if (property === "z-index") classes.push(`z-${arbitrary(value)}`);
    else if (property === "box-shadow")
      classes.push(`shadow-${arbitrary(value)}`);
    else if (property === "flex-grow")
      classes.push(value === "1" ? "grow" : `grow-${arbitrary(value)}`);
    else if (property === "flex-shrink")
      classes.push(value === "0" ? "shrink-0" : `shrink-${arbitrary(value)}`);
    else if (property === "grid-template-columns")
      classes.push(`grid-cols-${arbitrary(value)}`);
    else if (property === "aspect-ratio")
      classes.push(`aspect-${arbitrary(value.replace(/\s*\/\s*/, "/"))}`);
    else classes.push(`[${property}:${value.replace(/\s+/g, "_")}]`);
  }
  return [...new Set(classes)].join(" ");
}

export function generateCode(
  format: CodeFormat,
  snap: Snapshot,
  tag: string,
  options: CodeOptions,
  selector?: string,
): string {
  if (format === "tailwind") {
    // Tailwind's scale is in px; ignore the rem preference here.
    const declarations = buildDeclarations(snap, tag, {
      ...options,
      unit: "px",
      colorFormat: "rgb",
    });
    return toTailwind(declarations);
  }
  const declarations = buildDeclarations(snap, tag, options);
  return format === "react"
    ? toReactStyle(declarations)
    : toCss(declarations, selector);
}
