/**
 * One bounded, time-sliced pass over the page that collects colors,
 * gradients, text styles, contrast and assets. Abortable, reports progress.
 */
import {
  colorKey,
  contrastRatio,
  isLargeText,
  parseColor,
  wcag,
  type RGBA,
} from "../core/color";
import { safeFileName, slug } from "../core/format";
import { fileNameFromUrl, formatFromUrl } from "../core/messages";
import {
  groupTextStyles,
  summarizeFamilies,
  type FamilySummary,
  type TextSample,
  type TextStyle,
} from "../core/typography";
import {
  extractColorTokens,
  extractGradients,
  extractUrls,
  px,
} from "../core/values";
import {
  absoluteUrl,
  directText,
  effectiveBackground,
  isVisible,
  yieldToPage,
  type Backdrop,
} from "./dom";
import { idOf } from "./registry";
import { fontFaceSources } from "./rules";
import { serializeSvg } from "./svg";

export type ColorCategory =
  | "text"
  | "background"
  | "border"
  | "shadow"
  | "svg"
  | "gradient"
  | "outline";
export const COLOR_CATEGORIES: ColorCategory[] = [
  "text",
  "background",
  "border",
  "shadow",
  "svg",
  "gradient",
  "outline",
];

export interface ColorUse {
  key: string;
  color: RGBA;
  count: number;
  categories: Partial<Record<ColorCategory, number>>;
  ids: number[];
}

export interface GradientUse {
  value: string;
  count: number;
  colors: RGBA[];
  ids: number[];
}

export interface ContrastItem {
  id: number;
  text: string;
  fg: RGBA;
  bg: RGBA;
  ratio: number;
  large: boolean;
  level: "AAA" | "AA" | "Fail";
  size: number;
  weight: number;
  bgImage: boolean;
}

export type AssetKind =
  | "image"
  | "svg"
  | "background"
  | "icon"
  | "video"
  | "meta"
  | "font";

export interface Asset {
  key: string;
  kind: AssetKind;
  url?: string;
  svg?: string;
  name: string;
  format: string;
  width?: number;
  height?: number;
  alt?: string;
  count: number;
  ids: number[];
  /** Transfer size from Resource Timing when the server exposes it. */
  bytes?: number;
}

export interface FontInfo {
  family: string;
  weight: string;
  style: string;
  status: string;
  urls: string[];
}

export interface PageReport {
  url: string;
  title: string;
  host: string;
  elements: number;
  truncated: boolean;
  durationMs: number;
  colors: ColorUse[];
  gradients: GradientUse[];
  textStyles: TextStyle[];
  families: FamilySummary[];
  fonts: FontInfo[];
  contrast: ContrastItem[];
  assets: Asset[];
  blockedSheets: number;
}

export const MAX_ELEMENTS = 25_000;
const MAX_IDS = 300;
const MAX_ASSETS = 400;
const MAX_SVGS = 300;
const MAX_CONTRAST = 5_000;
const SLICE_MS = 8;

function transferSize(url: string): number | undefined {
  try {
    const entries = performance.getEntriesByName(
      url,
    ) as PerformanceResourceTiming[];
    const size = entries.find((e) => e.encodedBodySize > 0)?.encodedBodySize;
    return size && size > 0 ? size : undefined;
  } catch {
    return undefined;
  }
}

export async function scanPage(
  host: Element,
  signal: AbortSignal,
  onProgress: (fraction: number) => void,
): Promise<PageReport> {
  const started = performance.now();
  const colors = new Map<string, ColorUse>();
  const gradients = new Map<string, GradientUse>();
  const samples: TextSample[] = [];
  const contrast: ContrastItem[] = [];
  const assets = new Map<string, Asset>();
  const backdrops = new Map<Element, Backdrop>();
  let svgCount = 0;

  const addColor = (value: string, category: ColorCategory, id: number) => {
    const color = parseColor(value);
    if (!color || color.a === 0) return;
    const key = colorKey(color);
    let use = colors.get(key);
    if (!use) {
      use = { key, color, count: 0, categories: {}, ids: [] };
      colors.set(key, use);
    }
    use.count++;
    use.categories[category] = (use.categories[category] ?? 0) + 1;
    if (use.ids.length < MAX_IDS && use.ids[use.ids.length - 1] !== id)
      use.ids.push(id);
  };

  const addAsset = (asset: Omit<Asset, "count" | "ids">, id?: number) => {
    let existing = assets.get(asset.key);
    if (!existing) {
      if (assets.size >= MAX_ASSETS) return;
      existing = { ...asset, count: 0, ids: [] };
      assets.set(asset.key, existing);
    }
    existing.count++;
    if (id !== undefined && existing.ids.length < MAX_IDS)
      existing.ids.push(id);
    if (!existing.width && asset.width) {
      existing.width = asset.width;
      existing.height = asset.height;
    }
  };

  const urlAsset = (
    kind: AssetKind,
    raw: string,
    id?: number,
    extra: Partial<Asset> = {},
    element?: Element,
  ) => {
    const url = absoluteUrl(raw);
    if (!url || url.startsWith("blob:")) return;
    const format = formatFromUrl(url);
    let name = fileNameFromUrl(url, format.toLowerCase());
    // Inline data: URLs have no file name; borrow one from the element.
    if (url.startsWith("data:")) {
      const label = extra.alt || element?.id || element?.classList[0] || kind;
      name = `${safeFileName(slug(label, kind), kind)}.${format.toLowerCase() || "bin"}`;
    }
    addAsset(
      { key: url, kind, url, name, format, bytes: transferSize(url), ...extra },
      id,
    );
  };

  // Snapshot the list: the live collection shifts if the page mutates while we yield.
  const live = (document.body ?? document.documentElement).getElementsByTagName(
    "*",
  );
  const pageElements = live.length;
  const all = Array.prototype.slice.call(live, 0, MAX_ELEMENTS) as Element[];
  const total = all.length;
  let visited = 0;
  let sliceStart = performance.now();

  for (let index = 0; index < total; index++) {
    if (performance.now() - sliceStart > SLICE_MS) {
      onProgress(index / total);
      await yieldToPage();
      signal.throwIfAborted();
      sliceStart = performance.now();
    }
    const element = all[index];
    if (!element || element === host || host.contains(element)) continue;
    const tag = element.localName;
    if (
      tag === "script" ||
      tag === "style" ||
      tag === "noscript" ||
      tag === "template" ||
      tag === "head"
    )
      continue;
    const inSvg =
      element instanceof SVGElement && !(element instanceof SVGSVGElement);
    if (!inSvg && !isVisible(element)) continue;
    visited++;
    const style = getComputedStyle(element);
    const id = idOf(element);

    const text = inSvg ? "" : directText(element, 80);
    if (text) {
      addColor(style.color, "text", id);
      samples.push({
        tag,
        role: element.getAttribute("role"),
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        fontWeight: style.fontWeight,
        lineHeight: style.lineHeight,
        letterSpacing: style.letterSpacing,
        fontStyle: style.fontStyle,
        textTransform: style.textTransform,
        color: style.color,
        id,
      });
      const fg = parseColor(style.color);
      if (fg && fg.a > 0 && contrast.length < MAX_CONTRAST) {
        const backdrop = effectiveBackground(element, backdrops);
        const size = px(style.fontSize) ?? 16;
        const weight = Number.parseInt(style.fontWeight, 10) || 400;
        const result = wcag(
          contrastRatio(fg, backdrop.color),
          isLargeText(size, weight),
        );
        contrast.push({
          id,
          text,
          fg,
          bg: backdrop.color,
          ratio: result.ratio,
          large: result.large,
          level: result.level,
          size,
          weight,
          bgImage: backdrop.image,
        });
      }
      for (const token of extractColorTokens(style.textShadow))
        addColor(token, "shadow", id);
    }

    addColor(style.backgroundColor, "background", id);
    for (const side of ["top", "right", "bottom", "left"]) {
      const width = px(style.getPropertyValue(`border-${side}-width`)) ?? 0;
      if (
        width > 0 &&
        style.getPropertyValue(`border-${side}-style`) !== "none"
      )
        addColor(style.getPropertyValue(`border-${side}-color`), "border", id);
    }
    if (style.outlineStyle !== "none" && (px(style.outlineWidth) ?? 0) > 0)
      addColor(style.outlineColor, "outline", id);
    if (style.boxShadow !== "none")
      for (const token of extractColorTokens(style.boxShadow))
        addColor(token, "shadow", id);
    if (element instanceof SVGElement) {
      if (style.fill && style.fill !== "none") addColor(style.fill, "svg", id);
      if (style.stroke && style.stroke !== "none")
        addColor(style.stroke, "svg", id);
    }

    const backgroundImage = style.backgroundImage;
    if (backgroundImage && backgroundImage !== "none") {
      for (const gradient of extractGradients(backgroundImage)) {
        let use = gradients.get(gradient);
        if (!use) {
          if (gradients.size >= 200) continue;
          use = {
            value: gradient,
            count: 0,
            colors: extractColorTokens(gradient)
              .map(parseColor)
              .filter((c): c is RGBA => !!c),
            ids: [],
          };
          gradients.set(gradient, use);
        }
        use.count++;
        if (use.ids.length < MAX_IDS) use.ids.push(id);
        for (const color of use.colors)
          addColor(colorKey(color), "gradient", id);
      }
      for (const url of extractUrls(backgroundImage))
        urlAsset("background", url, id, {}, element);
    }
    const mask =
      style.getPropertyValue("mask-image") ||
      style.getPropertyValue("-webkit-mask-image");
    if (mask && mask !== "none")
      for (const url of extractUrls(mask))
        urlAsset("background", url, id, {}, element);

    if (element instanceof HTMLImageElement) {
      const src = element.currentSrc || element.src;
      if (src)
        urlAsset(
          "image",
          src,
          id,
          {
            width: element.naturalWidth || undefined,
            height: element.naturalHeight || undefined,
            alt: element.alt.slice(0, 200),
          },
          element,
        );
    } else if (element instanceof HTMLVideoElement && element.poster) {
      urlAsset("video", element.poster, id);
    } else if (
      element instanceof HTMLInputElement &&
      element.type === "image" &&
      element.src
    ) {
      urlAsset("image", element.src, id);
    } else if (
      element instanceof SVGSVGElement &&
      !element.ownerSVGElement &&
      svgCount < MAX_SVGS
    ) {
      const markup = serializeSvg(element);
      if (markup) {
        svgCount++;
        const rect = element.getBoundingClientRect();
        const label =
          element.getAttribute("aria-label") ||
          element.querySelector("title")?.textContent ||
          "";
        addAsset(
          {
            key: `svg:${markup.length}:${markup.slice(0, 400)}:${markup.slice(-200)}`,
            kind: "svg",
            svg: markup,
            name: `${(label || "icon").slice(0, 40)}.svg`,
            format: "SVG",
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            alt: label.slice(0, 200),
          },
          id,
        );
      }
    }
  }
  signal.throwIfAborted();

  for (const link of document.querySelectorAll<HTMLLinkElement>(
    'link[rel~="icon" i], link[rel="apple-touch-icon" i], link[rel="mask-icon" i]',
  ))
    if (link.href)
      urlAsset("icon", link.href, undefined, {
        alt: link.sizes?.value ? `icon ${link.sizes.value}` : "favicon",
      });
  for (const meta of document.querySelectorAll<HTMLMetaElement>(
    'meta[property="og:image" i], meta[name="twitter:image" i], meta[property="og:image:url" i]',
  ))
    if (meta.content)
      urlAsset("meta", meta.content, undefined, {
        alt: meta.getAttribute("property") ?? meta.name,
      });

  // Fonts: loaded faces from the FontFaceSet plus readable @font-face sources.
  const { fonts: sources, blocked } = fontFaceSources();
  const fonts: FontInfo[] = [];
  const seen = new Set<string>();
  for (const face of document.fonts) {
    const family = face.family.replace(/^["']|["']$/g, "");
    const key = `${family}|${face.weight}|${face.style}`;
    if (seen.has(key) || fonts.length >= 200) continue;
    seen.add(key);
    const source = sources.find(
      (s) =>
        s.family === family &&
        (s.weight === face.weight || s.weight === "") &&
        s.style === face.style,
    );
    fonts.push({
      family,
      weight: face.weight,
      style: face.style,
      status: face.status,
      urls: source?.urls ?? [],
    });
  }
  for (const source of sources) {
    const key = `${source.family}|${source.weight}|${source.style}`;
    if (seen.has(key)) continue;
    seen.add(key);
    fonts.push({
      family: source.family,
      weight: source.weight,
      style: source.style,
      status: "unloaded",
      urls: source.urls,
    });
  }
  for (const font of fonts)
    for (const url of font.urls.slice(0, 1))
      if (font.status === "loaded")
        urlAsset("font", url, undefined, {
          alt: `${font.family} ${font.weight}${font.style !== "normal" ? ` ${font.style}` : ""}`,
        });

  const textStyles = groupTextStyles(samples);
  onProgress(1);
  return {
    url: location.href,
    title: document.title.slice(0, 200),
    host: location.hostname,
    elements: visited,
    truncated: pageElements > MAX_ELEMENTS,
    durationMs: Math.round(performance.now() - started),
    colors: [...colors.values()].sort((a, b) => b.count - a.count),
    gradients: [...gradients.values()].sort((a, b) => b.count - a.count),
    textStyles,
    families: summarizeFamilies(textStyles),
    fonts,
    contrast,
    assets: [...assets.values()],
    blockedSheets: blocked,
  };
}
