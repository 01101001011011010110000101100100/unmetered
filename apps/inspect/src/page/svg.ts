/**
 * Serializes an inline <svg> into standalone markup: resolves same-document
 * <use href="#id"> sprite references, bakes `currentColor`, sets an explicit
 * size and drops scripts, event handlers and foreign content.
 */
export const MAX_SVG_MARKUP = 200_000;

function sanitize(root: Element): void {
  for (const el of [root, ...root.querySelectorAll("*")]) {
    const tag = el.localName.toLowerCase();
    if (tag === "script" || tag === "foreignobject" || tag === "iframe") {
      el.remove();
      continue;
    }
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      const value = attr.value.trim().toLowerCase();
      if (name.startsWith("on")) el.removeAttribute(attr.name);
      else if (
        (name === "href" || name === "xlink:href") &&
        value.startsWith("javascript:")
      )
        el.removeAttribute(attr.name);
    }
  }
}

export function serializeSvg(svg: SVGSVGElement): string | null {
  try {
    const clone = svg.cloneNode(true) as SVGSVGElement;
    const doc = svg.ownerDocument;
    // Inline referenced symbols so sprite icons render on their own.
    const uses = [...clone.querySelectorAll("use")].slice(0, 50);
    let defs: SVGDefsElement | null = null;
    const added = new Set<string>();
    for (const use of uses) {
      const href =
        use.getAttribute("href") ?? use.getAttribute("xlink:href") ?? "";
      if (!href.startsWith("#")) continue;
      const id = href.slice(1);
      if (added.has(id) || clone.querySelector(`[id="${CSS.escape(id)}"]`))
        continue;
      const target = doc.getElementById(id);
      if (!target || !(target instanceof SVGElement)) continue;
      defs ??= clone.insertBefore(
        doc.createElementNS("http://www.w3.org/2000/svg", "defs"),
        clone.firstChild,
      );
      defs.append(target.cloneNode(true));
      added.add(id);
    }
    sanitize(clone);
    const rect = svg.getBoundingClientRect();
    const style = getComputedStyle(svg);
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    if (!clone.getAttribute("width") && rect.width)
      clone.setAttribute("width", String(Math.round(rect.width)));
    if (!clone.getAttribute("height") && rect.height)
      clone.setAttribute("height", String(Math.round(rect.height)));
    if (!clone.getAttribute("viewBox") && rect.width && rect.height)
      clone.setAttribute(
        "viewBox",
        `0 0 ${Math.round(rect.width)} ${Math.round(rect.height)}`,
      );
    // currentColor and inherited fill come from the page's CSS; bake them in.
    clone.setAttribute("color", style.color);
    if (
      !clone.getAttribute("fill") &&
      style.fill &&
      style.fill !== "rgb(0, 0, 0)"
    )
      clone.setAttribute("fill", style.fill);
    const markup = new XMLSerializer().serializeToString(clone);
    return markup.length <= MAX_SVG_MARKUP ? markup : null;
  } catch {
    return null;
  }
}

export function svgDataUrl(markup: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
}
