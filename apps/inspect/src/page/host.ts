/**
 * Creates the closed shadow root that holds the overlay and the panel.
 * Styles use a constructed stylesheet: unlike a <style> element it is not
 * subject to the page's style-src Content Security Policy.
 */
import type { Mount } from "./controller";

const HOST_STYLE = [
  "all: initial",
  "position: fixed",
  "inset: 0 auto auto 0",
  "width: 0",
  "height: 0",
  "margin: 0",
  "padding: 0",
  "border: 0",
  "background: transparent",
  "overflow: visible",
  "display: block",
  "z-index: 2147483647",
  "color-scheme: normal",
]
  .map((rule) => `${rule} !important`)
  .join(";");

/**
 * @property rules only register at document level, so inside a shadow root
 * Tailwind's custom properties would have no initial values (borders, shadows
 * and transforms break). Re-declare them as plain defaults in the lowest layer.
 */
export function shadowSafeCss(css: string): string {
  const defaults: string[] = [];
  const re = /@property\s+(--[\w-]+)\s*\{([^}]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(css))) {
    const initial = /initial-value\s*:\s*([^;]+);?/.exec(match[2])?.[1]?.trim();
    if (initial !== undefined) defaults.push(`${match[1]}:${initial}`);
  }
  if (defaults.length === 0) return css;
  return `@layer properties{:host,*,::before,::after,::backdrop{${defaults.join(";")}}}\n${css}`;
}

export interface HostMount extends Mount {
  appRoot: HTMLElement;
}

export function mountHost(css: string): HostMount {
  const host = document.createElement("unmetered-inspect");
  host.setAttribute("style", HOST_STYLE);
  const shadow = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(shadowSafeCss(css));
  shadow.adoptedStyleSheets = [sheet];

  const layer = document.createElement("div");
  layer.className = "ov-layer";
  layer.setAttribute("aria-hidden", "true");
  // Captures the pointer while inspecting (see picker.ts); below the panel.
  const glass = document.createElement("div");
  glass.className = "ov-glass";
  glass.hidden = true;
  const appRoot = document.createElement("div");
  appRoot.className = "um-root";
  shadow.append(layer, glass, appRoot);

  // Keep our keystrokes and clicks away from the page's own shortcuts and
  // outside-click handlers (they still reach our own React handlers first).
  for (const type of [
    "keydown",
    "keyup",
    "keypress",
    "input",
    "paste",
    "copy",
    "cut",
    "wheel",
    "click",
    "mousedown",
    "pointerdown",
    "focusin",
    "focusout",
  ])
    shadow.addEventListener(type, (event) => event.stopPropagation());

  document.documentElement.append(host);
  // The top layer keeps the panel above the page's own popovers and
  // transformed/filtered ancestors where the Popover API is available.
  try {
    host.setAttribute("popover", "manual");
    host.showPopover();
  } catch {
    host.removeAttribute("popover");
  }
  return { host, shadow, layer, glass, appRoot };
}
