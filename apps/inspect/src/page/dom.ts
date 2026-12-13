/** DOM helpers for reading the inspected page. */
import { composite, parseColor, type RGBA } from "../core/color";

export const WHITE: RGBA = { r: 255, g: 255, b: 255, a: 1 };

export function shortLabel(element: Element): string {
  const tag = element.tagName.toLowerCase();
  const id = element.id ? `#${element.id.slice(0, 40)}` : "";
  const classes = [...element.classList]
    .slice(0, 3)
    .map((c) => `.${c.slice(0, 30)}`)
    .join("");
  return `${tag}${id}${classes}`;
}

const escape = (value: string) =>
  typeof CSS !== "undefined" && CSS.escape
    ? CSS.escape(value)
    : value.replace(/[^\w-]/g, "\\$&");

/** A reasonably short selector that uniquely identifies the element. */
export function uniqueSelector(element: Element): string {
  const parts: string[] = [];
  let current: Element | null = element;
  const root = element.ownerDocument;
  for (let depth = 0; current && depth < 8; depth++) {
    if (current === root.documentElement) {
      parts.unshift("html");
      break;
    }
    if (current.id) {
      const idSelector = `#${escape(current.id)}`;
      try {
        if (root.querySelectorAll(idSelector).length === 1) {
          parts.unshift(idSelector);
          break;
        }
      } catch {
        // ignore invalid ids
      }
    }
    let part = current.tagName.toLowerCase();
    const parent: Element | null = current.parentElement;
    if (parent) {
      const same = [...parent.children].filter(
        (child) => child.tagName === current!.tagName,
      );
      if (same.length > 1) part += `:nth-of-type(${same.indexOf(current) + 1})`;
    }
    parts.unshift(part);
    current = parent;
  }
  return parts.join(" > ");
}

export function isVisible(element: Element): boolean {
  const check = (
    element as Element & { checkVisibility?: (o?: object) => boolean }
  ).checkVisibility;
  if (
    check &&
    !check.call(element, { opacityProperty: true, visibilityProperty: true })
  )
    return false;
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

export function directText(element: Element, max = 120): string {
  let text = "";
  for (const node of element.childNodes) {
    if (node.nodeType === 3) text += node.textContent ?? "";
    if (text.length > max * 4) break;
  }
  return text.replace(/\s+/g, " ").trim().slice(0, max);
}

export interface Backdrop {
  color: RGBA;
  /** An ancestor paints an image/gradient, so the real backdrop may differ. */
  image: boolean;
}

/**
 * Solid color behind an element, compositing translucent ancestor
 * backgrounds down to an opaque one (or white, the canvas default).
 * Results are memoized per scan through `cache`.
 */
export function effectiveBackground(
  element: Element,
  cache?: Map<Element, Backdrop>,
): Backdrop {
  const chain: { el: Element; color: RGBA; image: boolean }[] = [];
  let current: Element | null = element;
  let base: Backdrop = { color: WHITE, image: false };
  while (current) {
    const cached = cache?.get(current);
    if (cached) {
      base = cached;
      break;
    }
    const style = getComputedStyle(current);
    const color = parseColor(style.backgroundColor) ?? {
      r: 0,
      g: 0,
      b: 0,
      a: 0,
    };
    const image =
      style.backgroundImage !== "none" && style.backgroundImage !== "";
    chain.push({ el: current, color, image });
    if (color.a >= 1) {
      base = { color, image };
      chain.pop();
      cache?.set(current, base);
      break;
    }
    current = current.parentElement;
  }
  for (let i = chain.length - 1; i >= 0; i--) {
    const link = chain[i];
    base = {
      color: link.color.a > 0 ? composite(link.color, base.color) : base.color,
      image: base.image || link.image,
    };
    cache?.set(link.el, base);
  }
  return base;
}

/** Absolute URL, or "" for unsupported/invalid values. */
export function absoluteUrl(url: string, base = document.baseURI): string {
  try {
    const parsed = new URL(url, base);
    if (["http:", "https:", "data:", "blob:"].includes(parsed.protocol))
      return parsed.href;
  } catch {
    // ignore
  }
  return "";
}

/** Waits for the next animation frame or a short timeout when hidden. */
export function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (document.visibilityState === "hidden") setTimeout(resolve, 0);
    else requestAnimationFrame(() => resolve());
  });
}

/** Yields to the event loop (keeps the page responsive during long scans). */
export function yieldToPage(): Promise<void> {
  const scheduler = (
    globalThis as { scheduler?: { yield?: () => Promise<void> } }
  ).scheduler;
  if (scheduler?.yield) return scheduler.yield();
  return new Promise((resolve) => setTimeout(resolve, 0));
}
