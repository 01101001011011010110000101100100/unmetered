/** Reads one element into plain, serializable data for the Element tab. */
import {
  contrastRatio,
  isLargeText,
  parseColor,
  wcag,
  type RGBA,
  type WcagResult,
} from "../core/color";
import { ALL_PROPERTIES, type Snapshot } from "../core/css-gen";
import { formatFromUrl } from "../core/messages";
import { extractColorTokens, extractUrls, px } from "../core/values";
import {
  absoluteUrl,
  directText,
  effectiveBackground,
  shortLabel,
  uniqueSelector,
} from "./dom";
import { idOf } from "./registry";
import { serializeSvg } from "./svg";

export type Sides = [number, number, number, number];

export interface BoxModel {
  margin: Sides;
  border: Sides;
  padding: Sides;
  width: number;
  height: number;
  contentWidth: number;
  contentHeight: number;
}

export interface ElementColor {
  label: string;
  value: string;
  color: RGBA;
}

export interface ElementInfo {
  id: number;
  tag: string;
  label: string;
  idAttr: string;
  classes: string[];
  selector: string;
  ancestors: { id: number; label: string }[];
  box: BoxModel;
  computed: Snapshot;
  text: string;
  hasText: boolean;
  colors: ElementColor[];
  contrast?: WcagResult & { fg: RGBA; bg: RGBA; bgImage: boolean };
  image?: {
    url: string;
    width: number;
    height: number;
    alt: string;
    format: string;
  };
  backgroundUrls: string[];
  svg?: string;
  attributes: { name: string; value: string }[];
  canParent: boolean;
  canChild: boolean;
  canPrev: boolean;
  canNext: boolean;
}

const sides = (style: CSSStyleDeclaration, kind: string, suffix = ""): Sides =>
  ["top", "right", "bottom", "left"].map(
    (s) => px(style.getPropertyValue(`${kind}-${s}${suffix}`)) ?? 0,
  ) as Sides;

export function readBox(
  element: Element,
  style = getComputedStyle(element),
): BoxModel {
  const rect = element.getBoundingClientRect();
  const border = sides(style, "border", "-width");
  const padding = sides(style, "padding");
  return {
    margin: sides(style, "margin"),
    border,
    padding,
    width: rect.width,
    height: rect.height,
    contentWidth: Math.max(
      0,
      rect.width - border[1] - border[3] - padding[1] - padding[3],
    ),
    contentHeight: Math.max(
      0,
      rect.height - border[0] - border[2] - padding[0] - padding[2],
    ),
  };
}

const SKIPPED_ATTRIBUTES = new Set(["class", "id", "style"]);

export function inspectElement(element: Element): ElementInfo {
  const style = getComputedStyle(element);
  const computed: Snapshot = {};
  for (const property of ALL_PROPERTIES)
    computed[property] = style.getPropertyValue(property);
  const parent = element.parentElement;
  if (parent) computed["--parent-display"] = getComputedStyle(parent).display;

  const tag = element.tagName.toLowerCase();
  const text =
    directText(element) ||
    (element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  const hasText = directText(element, 1).length > 0;

  const colors: ElementColor[] = [];
  const addColor = (label: string, value: string) => {
    const color = parseColor(value);
    if (!color || color.a === 0) return;
    if (colors.some((c) => c.label === label && c.value === value)) return;
    colors.push({ label, value, color });
  };
  if (hasText || element instanceof SVGElement) addColor("Text", style.color);
  addColor("Background", style.backgroundColor);
  for (const side of ["top", "right", "bottom", "left"])
    if (
      (px(style.getPropertyValue(`border-${side}-width`)) ?? 0) > 0 &&
      style.getPropertyValue(`border-${side}-style`) !== "none"
    )
      addColor("Border", style.getPropertyValue(`border-${side}-color`));
  if (style.outlineStyle !== "none" && (px(style.outlineWidth) ?? 0) > 0)
    addColor("Outline", style.outlineColor);
  for (const token of extractColorTokens(style.boxShadow))
    addColor("Box shadow", token);
  for (const token of extractColorTokens(style.textShadow))
    addColor("Text shadow", token);
  for (const token of extractColorTokens(style.backgroundImage))
    addColor("Gradient", token);
  if (element instanceof SVGElement) {
    if (style.fill !== "none") addColor("Fill", style.fill);
    if (style.stroke !== "none") addColor("Stroke", style.stroke);
  }

  let contrast: ElementInfo["contrast"];
  const fg = parseColor(style.color);
  if (hasText && fg) {
    const backdrop = effectiveBackground(element);
    const size = px(style.fontSize) ?? 16;
    const weight = Number.parseInt(style.fontWeight, 10) || 400;
    const ratio = contrastRatio(fg, backdrop.color);
    contrast = {
      ...wcag(ratio, isLargeText(size, weight)),
      fg,
      bg: backdrop.color,
      bgImage: backdrop.image,
    };
  }

  let image: ElementInfo["image"];
  if (element instanceof HTMLImageElement) {
    const url = element.currentSrc || element.src;
    image = {
      url,
      width: element.naturalWidth,
      height: element.naturalHeight,
      alt: element.alt,
      format: formatFromUrl(url),
    };
  } else if (element instanceof HTMLVideoElement && element.poster) {
    image = {
      url: element.poster,
      width: element.videoWidth,
      height: element.videoHeight,
      alt: "Video poster",
      format: formatFromUrl(element.poster),
    };
  }
  const backgroundUrls = extractUrls(style.backgroundImage)
    .map((u) => absoluteUrl(u))
    .filter(Boolean)
    .slice(0, 10);

  const svgRoot =
    element instanceof SVGSVGElement
      ? element
      : element instanceof SVGElement
        ? element.ownerSVGElement
        : null;
  const svg = svgRoot ? (serializeSvg(svgRoot) ?? undefined) : undefined;

  const attributes = [...element.attributes]
    .filter((a) => !SKIPPED_ATTRIBUTES.has(a.name))
    .slice(0, 24)
    .map((a) => ({ name: a.name.slice(0, 60), value: a.value.slice(0, 300) }));

  const ancestors: ElementInfo["ancestors"] = [];
  for (
    let a = element.parentElement, i = 0;
    a && i < 6;
    a = a.parentElement, i++
  )
    ancestors.unshift({ id: idOf(a), label: shortLabel(a) });

  return {
    id: idOf(element),
    tag,
    label: shortLabel(element),
    idAttr: element.id,
    classes: [...element.classList].slice(0, 30),
    selector: uniqueSelector(element),
    ancestors,
    box: readBox(element, style),
    computed,
    text,
    hasText,
    colors,
    contrast,
    image,
    backgroundUrls,
    svg,
    attributes,
    canParent: !!parent && parent !== document.documentElement,
    canChild: element.firstElementChild !== null,
    canPrev: element.previousElementSibling !== null,
    canNext: element.nextElementSibling !== null,
  };
}
