/** Small DOM helpers and styles for UI injected into closed shadow roots. */

type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, string | boolean | number | undefined> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (key === "text") element.textContent = String(value);
    else if (key === "className") element.className = String(value);
    else element.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children)
    if (child)
      element.append(
        typeof child === "string" ? document.createTextNode(child) : child,
      );
  return element;
}

export const Z_TOP = 2147483647;

export const OVERLAY_CSS = `
:host{all:initial}
*{box-sizing:border-box}
[hidden]{display:none!important}
.ui{--bg:#1c2028;--fg:#f4f4f5;--muted:#a1a1aa;--line:#373d48;--field:#101217;--accent:#a3e635;--on-accent:#101217;--hover:#252a34;
  font:13px/1.4 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--fg);-webkit-font-smoothing:antialiased}
@media (prefers-color-scheme:light){.ui{--bg:#ffffff;--fg:#171a20;--muted:#535b68;--line:#d3d9e1;--field:#f7f8fa;--hover:#eef1f4}}
.panel{position:fixed;z-index:${Z_TOP};display:flex;align-items:center;gap:6px;max-width:calc(100vw - 16px);padding:6px;border:1px solid var(--line);border-radius:10px;background:var(--bg);box-shadow:0 8px 28px rgba(0,0,0,.28),0 1px 2px rgba(0,0,0,.2)}
.panel.column{flex-direction:column;align-items:stretch;gap:10px;padding:12px;width:320px}
.brand{display:grid;place-items:center;flex:none;width:24px;height:24px;border-radius:6px;background:#101217;color:var(--accent)}
.brand svg{width:16px;height:16px}
.label{min-width:0;max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 4px}
.label b{font-weight:600}
.muted{color:var(--muted)}
.sep{width:1px;align-self:stretch;margin:2px 2px;background:var(--line)}
button{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:6px;height:28px;padding:0 10px;border-radius:6px;font-family:inherit;font-size:12.5px;font-weight:500;line-height:1;color:var(--fg);cursor:pointer;white-space:nowrap}
button:hover{background:var(--hover)}
button.primary{background:var(--accent);color:var(--on-accent)}
button.primary:hover{background:#bef264}
button.icon{width:28px;padding:0}
button:disabled{opacity:.5;cursor:default;pointer-events:none}
button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
button svg{width:15px;height:15px}
.title{display:flex;align-items:center;gap:8px;font-weight:600}
.title .grow{flex:1}
.row{display:flex;align-items:center;gap:8px}
.row>label{flex:1;color:var(--muted)}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.field{display:flex;flex-direction:column;gap:4px;color:var(--muted);font-size:12px}
input[type=number],select{all:unset;box-sizing:border-box;height:28px;padding:0 8px;border:1px solid var(--line);border-radius:6px;background:var(--field);color:var(--fg);font-family:inherit;font-size:13px;width:100%}
select{appearance:auto}
input[type=checkbox]{accent-color:var(--accent);width:14px;height:14px;margin:0}
.check{display:flex;align-items:center;gap:8px;color:var(--fg)}
.note{font-size:12px;color:var(--muted)}
.warn{font-size:12px;color:#fbbf24}
@media (prefers-color-scheme:light){.warn{color:#92400e}}
.stats{display:flex;gap:16px;font-variant-numeric:tabular-nums}
.stats b{display:block;font-size:18px;font-weight:600}
.bar{height:4px;border-radius:2px;background:var(--line);overflow:hidden}
.bar>i{display:block;height:100%;background:var(--accent);transition:width .2s}
.actions{display:flex;gap:6px;justify-content:flex-end;flex-wrap:wrap}
.hint{position:fixed;z-index:${Z_TOP};top:12px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:8px;padding:6px 6px 6px 12px;border-radius:999px;border:1px solid var(--line);background:var(--bg);box-shadow:0 8px 28px rgba(0,0,0,.25)}
kbd{font:600 11px/1 ui-monospace,monospace;padding:3px 5px;border:1px solid var(--line);border-radius:4px;color:var(--muted)}
.target{position:fixed;z-index:${Z_TOP - 1};pointer-events:none;border:2px dashed var(--accent);border-radius:3px;box-sizing:border-box}
.target.locked{border-style:solid;background:rgba(163,230,53,.06)}
@media (prefers-reduced-motion:reduce){.bar>i{transition:none}}
`;

type Shape = [tag: string, attributes: Record<string, string>];
const ICONS: Record<string, Shape[]> = {
  logo: [
    [
      "path",
      {
        d: "M7 6v11c0 6 3 9 9 9s9-3 9-9V6h-5v11c0 3-1 4-4 4s-4-1-4-4V6H7Z",
        fill: "currentColor",
      },
    ],
  ],
  close: [["path", { d: "M18 6 6 18M6 6l12 12" }]],
  save: [
    [
      "path",
      {
        d: "M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z",
      },
    ],
    ["path", { d: "M17 21v-8H7v8M7 3v5h8" }],
  ],
  copy: [
    ["rect", { width: "14", height: "14", x: "8", y: "8", rx: "2" }],
    ["path", { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" }],
  ],
  pages: [
    ["path", { d: "m12 2 10 5-10 5L2 7l10-5Z" }],
    ["path", { d: "m2 17 10 5 10-5M2 12l10 5 10-5" }],
  ],
  pause: [
    ["rect", { x: "6", y: "4", width: "4", height: "16", rx: "1" }],
    ["rect", { x: "14", y: "4", width: "4", height: "16", rx: "1" }],
  ],
  play: [["path", { d: "m6 3 14 9-14 9V3Z" }]],
  check: [["path", { d: "M20 6 9 17l-5-5" }]],
};

const SVG_NS = "http://www.w3.org/2000/svg";

/** Builds static, extension-authored icons without HTML parsing sinks. */
export function icon(name: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", name === "logo" ? "0 0 32 32" : "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  if (name !== "logo") {
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
  }
  for (const [tag, attributes] of ICONS[name] ?? []) {
    const shape = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attributes))
      shape.setAttribute(key, value);
    svg.append(shape);
  }
  return svg;
}

export function button(
  label: string,
  options: {
    icon?: string;
    primary?: boolean;
    iconOnly?: boolean;
    title?: string;
  } = {},
): HTMLButtonElement {
  const element = h("button", {
    type: "button",
    className: [options.primary && "primary", options.iconOnly && "icon"]
      .filter(Boolean)
      .join(" "),
    title: options.title ?? (options.iconOnly ? label : undefined),
    "aria-label": options.iconOnly ? label : undefined,
  });
  if (options.icon) element.append(icon(options.icon));
  if (!options.iconOnly) element.append(label);
  return element;
}

export function brand(): HTMLElement {
  const mark = h("span", { className: "brand", "aria-hidden": "true" });
  mark.append(icon("logo"));
  return mark;
}

/** A host element with a closed shadow root and the shared stylesheet. */
export function createHost(name: string): {
  host: HTMLElement;
  root: ShadowRoot;
  ui: HTMLElement;
} {
  const host = document.createElement("unmetered-tables-ui");
  host.setAttribute("data-unmetered", name);
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = OVERLAY_CSS;
  const ui = h("div", { className: "ui" });
  root.append(style, ui);
  document.documentElement.append(host);
  return { host, root, ui };
}

/** Place a floating panel near a rectangle, kept inside the viewport. */
export function placeNear(panel: HTMLElement, rect: DOMRect | null): void {
  const width = panel.offsetWidth;
  const height = panel.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (!rect) {
    panel.style.left = `${Math.max(8, vw - width - 16)}px`;
    panel.style.top = `${Math.max(8, vh - height - 16)}px`;
    return;
  }
  const x = Math.max(8, Math.min(rect.left, vw - width - 8));
  const above = rect.top - height - 8;
  const below = rect.bottom + 8;
  let y: number;
  if (above >= 8) y = above;
  else if (below + height <= vh - 8) y = below;
  else y = Math.max(8, Math.min(vh - height - 8, rect.top + 8));
  panel.style.left = `${Math.round(x)}px`;
  panel.style.top = `${Math.round(y)}px`;
}
