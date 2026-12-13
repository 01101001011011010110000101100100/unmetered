import { Z_TOP } from "./overlay-ui";

/** Outlines are drawn for at most this many tables to bound page work. */
export const MAX_OUTLINES = 300;

const CSS = `
:host{all:initial}
.layer{position:fixed;inset:0;pointer-events:none;z-index:${Z_TOP - 2};contain:strict}
.box{position:fixed;left:0;top:0;box-sizing:border-box;border:1.5px dashed rgba(132,204,22,.75);border-radius:3px;pointer-events:none;will-change:transform}
.box.selected{border:2px solid #a3e635;background:rgba(163,230,53,.07);box-shadow:0 0 0 3px rgba(163,230,53,.18)}
.badge{position:absolute;left:-1.5px;bottom:100%;min-width:18px;height:18px;padding:0 5px;display:flex;align-items:center;justify-content:center;border-radius:4px 4px 4px 0;background:#1c2028;color:#d9f99d;font:600 11px/1 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-variant-numeric:tabular-nums;box-shadow:0 1px 3px rgba(0,0,0,.3)}
.box.inside .badge{bottom:auto;top:2px;left:2px;border-radius:4px}
.selected .badge{background:#a3e635;color:#101217}
[hidden]{display:none!important}
`;

interface Entry {
  id: string;
  element: Element;
  box: HTMLElement;
  clips: Element[];
  last: string;
}

function clippingAncestors(element: Element): Element[] {
  const result: Element[] = [];
  for (
    let parent = element.parentElement;
    parent && parent !== document.body && parent !== document.documentElement;
    parent = parent.parentElement
  ) {
    const style = getComputedStyle(parent);
    if (style.overflowX !== "visible" || style.overflowY !== "visible")
      result.push(parent);
  }
  return result;
}

/** Passive, non-interactive numbered outlines over detected tables. */
export function createOutlines(onRemoved: () => void) {
  let host: HTMLElement | undefined;
  let layer: HTMLElement | undefined;
  let entries: Entry[] = [];
  let selectedId: string | null = null;
  let frame = 0;
  let reported = false;
  let resizeObserver: ResizeObserver | undefined;
  let mutationObserver: MutationObserver | undefined;

  function render() {
    frame = 0;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    for (const entry of entries) {
      if (!entry.element.isConnected) {
        entry.box.hidden = true;
        if (!reported) {
          reported = true;
          onRemoved();
        }
        continue;
      }
      const rect = entry.element.getBoundingClientRect();
      let left = rect.left;
      let top = rect.top;
      let right = rect.right;
      let bottom = rect.bottom;
      for (const clip of entry.clips) {
        const bounds = clip.getBoundingClientRect();
        left = Math.max(left, bounds.left);
        top = Math.max(top, bounds.top);
        right = Math.min(right, bounds.right);
        bottom = Math.min(bottom, bounds.bottom);
      }
      const visible =
        right - left > 2 &&
        bottom - top > 2 &&
        right > 0 &&
        bottom > 0 &&
        left < vw &&
        top < vh;
      const selected = entry.id === selectedId;
      const key = visible
        ? `${Math.round(left)},${Math.round(top)},${Math.round(right - left)},${Math.round(bottom - top)},${selected}`
        : "hidden";
      if (key === entry.last) continue;
      entry.last = key;
      entry.box.hidden = !visible;
      if (!visible) continue;
      entry.box.style.transform = `translate(${Math.round(left)}px,${Math.round(top)}px)`;
      entry.box.style.width = `${Math.round(right - left)}px`;
      entry.box.style.height = `${Math.round(bottom - top)}px`;
      entry.box.classList.toggle("selected", selected);
      entry.box.classList.toggle("inside", top < 20);
    }
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(render);
  }

  function hide() {
    cancelAnimationFrame(frame);
    frame = 0;
    resizeObserver?.disconnect();
    mutationObserver?.disconnect();
    window.removeEventListener("scroll", schedule, true);
    window.removeEventListener("resize", schedule);
    host?.remove();
    host = undefined;
    layer = undefined;
    entries = [];
  }

  function show(items: { id: string; number: number; element: Element }[]) {
    hide();
    reported = false;
    host = document.createElement("unmetered-tables-outlines");
    const root = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = CSS;
    layer = document.createElement("div");
    layer.className = "layer";
    root.append(style, layer);
    resizeObserver = new ResizeObserver(schedule);
    entries = items.slice(0, MAX_OUTLINES).map((item) => {
      const box = document.createElement("div");
      box.className = "box";
      box.hidden = true;
      const badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = String(item.number);
      box.append(badge);
      layer?.append(box);
      resizeObserver?.observe(item.element);
      return {
        id: item.id,
        element: item.element,
        box,
        clips: clippingAncestors(item.element),
        last: "",
      };
    });
    document.documentElement.append(host);
    mutationObserver = new MutationObserver((records) => {
      // Ignore our own overlay updates.
      if (records.every((record) => host?.contains(record.target))) return;
      schedule();
    });
    mutationObserver.observe(document.body ?? document.documentElement, {
      childList: true,
      subtree: true,
    });
    window.addEventListener("scroll", schedule, {
      capture: true,
      passive: true,
    });
    window.addEventListener("resize", schedule, { passive: true });
    render();
  }

  return {
    show,
    hide,
    select(id: string | null) {
      selectedId = id;
      schedule();
    },
    get active() {
      return !!host;
    },
  };
}
