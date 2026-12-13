const INLINE_HIDDEN =
  /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))\s*(?:!important\s*)?(?:;|$)/i;

/**
 * Whether the element itself is hidden. Computed visibility is inherited, so
 * callers that walk down the tree only need the element's own style.
 * Falls back to attributes and inline style where no layout engine exists.
 */
export function ownHidden(element: Element): boolean {
  if (element.hasAttribute("hidden")) return true;
  const view = element.ownerDocument?.defaultView as
    | (Window & typeof globalThis)
    | null
    | undefined;
  if (view && typeof view.getComputedStyle === "function") {
    const style = view.getComputedStyle(element);
    if (style && typeof style.display === "string" && style.display !== "") {
      return (
        style.display === "none" ||
        style.visibility === "hidden" ||
        style.visibility === "collapse"
      );
    }
  }
  const inline = element.getAttribute("style");
  return inline !== null && INLINE_HIDDEN.test(inline);
}

/** Whether the element and all of its ancestors are rendered. */
export function isRendered(element: Element): boolean {
  const check = (element as Element & { checkVisibility?: unknown })
    .checkVisibility;
  if (typeof check === "function" && hasLayout(element.ownerDocument)) {
    return (
      element as Element & {
        checkVisibility(options?: { visibilityProperty?: boolean }): boolean;
      }
    ).checkVisibility({ visibilityProperty: true });
  }
  for (let node: Element | null = element; node; node = node.parentElement)
    if (ownHidden(node)) return false;
  return true;
}

const layoutCache = new WeakMap<Document, boolean>();
/** linkedom and other DOM-only environments report zero-sized layout. */
export function hasLayout(document: Document | null | undefined): boolean {
  if (!document) return false;
  const cached = layoutCache.get(document);
  if (cached !== undefined) return cached;
  const view = document.defaultView;
  const result =
    !!view &&
    typeof view.getComputedStyle === "function" &&
    typeof view.innerWidth === "number" &&
    view.innerWidth > 0;
  layoutCache.set(document, result);
  return result;
}

/** Screen-reader-only content: rendered but clipped to (almost) nothing. */
export function visuallyHidden(element: Element): boolean {
  if (!isRendered(element)) return true;
  if (!hasLayout(element.ownerDocument)) return false;
  const rect = element.getBoundingClientRect();
  return rect.width <= 1 || rect.height <= 1;
}
