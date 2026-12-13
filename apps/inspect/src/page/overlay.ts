/**
 * Visual layer drawn inside our shadow root: hover box model, selection,
 * located-instance outline and distance guides. Pointer-transparent.
 */
import { roundNumber } from "../core/format";
import { readBox } from "./snapshot";
import { shortLabel } from "./dom";

type Rect = { left: number; top: number; width: number; height: number };

function div(className: string, parent: HTMLElement): HTMLDivElement {
  const el = document.createElement("div");
  el.className = className;
  parent.append(el);
  return el;
}

function place(el: HTMLElement, rect: Rect) {
  el.style.transform = `translate(${rect.left}px, ${rect.top}px)`;
  el.style.width = `${Math.max(0, rect.width)}px`;
  el.style.height = `${Math.max(0, rect.height)}px`;
}

function frame(
  el: HTMLElement,
  rect: Rect,
  widths: [number, number, number, number],
) {
  place(el, rect);
  el.style.borderWidth = widths.map((w) => `${Math.max(0, w)}px`).join(" ");
}

const size = (w: number, h: number) =>
  `${roundNumber(w, 1)} × ${roundNumber(h, 1)}`;

export interface Overlay {
  hover(element: Element | null): void;
  select(element: Element | null): void;
  locate(element: Element | null, label?: string): void;
  measure(element: Element | null): void;
  setBoxModel(enabled: boolean): void;
  refresh(): void;
  destroy(): void;
}

export function createOverlay(layer: HTMLElement): Overlay {
  const hoverGroup = div("ov-group", layer);
  const margin = div("ov-margin", hoverGroup);
  const border = div("ov-border", hoverGroup);
  const padding = div("ov-padding", hoverGroup);
  const content = div("ov-content", hoverGroup);
  const outline = div("ov-outline", hoverGroup);
  const tip = div("ov-tip", layer);
  const tipName = document.createElement("span");
  tipName.className = "ov-tip-name";
  const tipSize = document.createElement("span");
  tipSize.className = "ov-tip-size";
  tip.append(tipName, tipSize);
  const selected = div("ov-selected", layer);
  const selectedTag = div("ov-selected-tag", layer);
  const located = div("ov-locate", layer);
  const locatedTag = div("ov-locate-tag", layer);
  const guides = div("ov-guides", layer);

  let hovered: Element | null = null;
  let selection: Element | null = null;
  let locatedEl: Element | null = null;
  let locatedLabel = "";
  let measured: Element | null = null;
  let boxModel = true;
  let frameRequest = 0;

  const hide = (...els: HTMLElement[]) =>
    els.forEach((el) => (el.hidden = true));
  const show = (...els: HTMLElement[]) =>
    els.forEach((el) => (el.hidden = false));

  function drawHover() {
    if (!hovered || !hovered.isConnected) {
      hide(hoverGroup, tip);
      return;
    }
    const rect = hovered.getBoundingClientRect();
    const box = readBox(hovered);
    show(hoverGroup, tip);
    if (boxModel) {
      show(margin, border, padding, content);
      const [mt, mr, mb, ml] = box.margin.map((m) => Math.max(0, m));
      frame(
        margin,
        {
          left: rect.left - ml,
          top: rect.top - mt,
          width: rect.width + ml + mr,
          height: rect.height + mt + mb,
        },
        [mt, mr, mb, ml],
      );
      frame(
        border,
        {
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
        },
        box.border,
      );
      const [bt, br, bb, bl] = box.border;
      const inner = {
        left: rect.left + bl,
        top: rect.top + bt,
        width: rect.width - bl - br,
        height: rect.height - bt - bb,
      };
      frame(padding, inner, box.padding);
      const [pt, pr, pb, pl] = box.padding;
      place(content, {
        left: inner.left + pl,
        top: inner.top + pt,
        width: inner.width - pl - pr,
        height: inner.height - pt - pb,
      });
    } else hide(margin, border, padding, content);
    place(outline, {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    });

    tipName.textContent = shortLabel(hovered).slice(0, 80);
    tipSize.textContent = size(rect.width, rect.height);
    const tipRect = tip.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    let top = rect.top - tipRect.height - 6;
    if (top < 4) top = rect.bottom + 6;
    if (top + tipRect.height > vh - 4)
      top = Math.max(4, Math.min(vh - tipRect.height - 4, rect.top + 4));
    const left = Math.min(
      Math.max(4, rect.left),
      Math.max(4, vw - tipRect.width - 4),
    );
    tip.style.transform = `translate(${left}px, ${top}px)`;
  }

  function drawSelected() {
    if (!selection || !selection.isConnected) {
      hide(selected, selectedTag);
      return;
    }
    const rect = selection.getBoundingClientRect();
    show(selected, selectedTag);
    place(selected, {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    });
    selectedTag.textContent = size(rect.width, rect.height);
    const top =
      rect.bottom + 4 + 20 < document.documentElement.clientHeight
        ? rect.bottom + 4
        : Math.max(4, rect.top - 24);
    selectedTag.style.transform = `translate(${Math.max(4, rect.left)}px, ${top}px)`;
  }

  function drawLocated() {
    if (!locatedEl || !locatedEl.isConnected) {
      hide(located, locatedTag);
      return;
    }
    const rect = locatedEl.getBoundingClientRect();
    show(located, locatedTag);
    place(located, {
      left: rect.left - 3,
      top: rect.top - 3,
      width: rect.width + 6,
      height: rect.height + 6,
    });
    locatedTag.textContent = locatedLabel;
    locatedTag.hidden = !locatedLabel;
    locatedTag.style.transform = `translate(${Math.max(4, rect.left - 3)}px, ${Math.max(4, rect.top - 26)}px)`;
  }

  function line(x1: number, y1: number, x2: number, y2: number, label: string) {
    const horizontal = y1 === y2;
    const el = document.createElement("div");
    el.className = horizontal ? "ov-line ov-line-h" : "ov-line ov-line-v";
    place(el, {
      left: Math.min(x1, x2),
      top: Math.min(y1, y2),
      width: horizontal ? Math.abs(x2 - x1) : 0,
      height: horizontal ? 0 : Math.abs(y2 - y1),
    });
    const tag = document.createElement("div");
    tag.className = "ov-line-tag";
    tag.textContent = label;
    tag.style.transform = horizontal
      ? `translate(${(x1 + x2) / 2}px, ${y1 - 22}px) translateX(-50%)`
      : `translate(${x1 + 6}px, ${(y1 + y2) / 2}px) translateY(-50%)`;
    guides.append(el, tag);
  }

  function drawMeasure() {
    guides.replaceChildren();
    if (
      !measured ||
      !selection ||
      measured === selection ||
      !measured.isConnected ||
      !selection.isConnected
    ) {
      guides.hidden = true;
      return;
    }
    guides.hidden = false;
    const a = selection.getBoundingClientRect();
    const b = measured.getBoundingClientRect();
    const px = (n: number) => `${roundNumber(n, 1)}px`;
    const contains = (o: DOMRect, i: DOMRect) =>
      i.left >= o.left &&
      i.right <= o.right &&
      i.top >= o.top &&
      i.bottom <= o.bottom;
    if (contains(a, b) || contains(b, a)) {
      const [outer, inner] = contains(a, b) ? [a, b] : [b, a];
      const cy = inner.top + inner.height / 2;
      const cx = inner.left + inner.width / 2;
      if (inner.left - outer.left > 0)
        line(outer.left, cy, inner.left, cy, px(inner.left - outer.left));
      if (outer.right - inner.right > 0)
        line(inner.right, cy, outer.right, cy, px(outer.right - inner.right));
      if (inner.top - outer.top > 0)
        line(cx, outer.top, cx, inner.top, px(inner.top - outer.top));
      if (outer.bottom - inner.bottom > 0)
        line(
          cx,
          inner.bottom,
          cx,
          outer.bottom,
          px(outer.bottom - inner.bottom),
        );
      return;
    }
    const overlapTop = Math.max(a.top, b.top);
    const overlapBottom = Math.min(a.bottom, b.bottom);
    const y =
      overlapBottom > overlapTop
        ? (overlapTop + overlapBottom) / 2
        : a.top + a.height / 2;
    if (b.left >= a.right) line(a.right, y, b.left, y, px(b.left - a.right));
    else if (a.left >= b.right)
      line(b.right, y, a.left, y, px(a.left - b.right));
    const overlapLeft = Math.max(a.left, b.left);
    const overlapRight = Math.min(a.right, b.right);
    const x =
      overlapRight > overlapLeft
        ? (overlapLeft + overlapRight) / 2
        : a.left + a.width / 2;
    if (b.top >= a.bottom) line(x, a.bottom, x, b.top, px(b.top - a.bottom));
    else if (a.top >= b.bottom)
      line(x, b.bottom, x, a.top, px(a.top - b.bottom));
  }

  const drawAll = () => {
    frameRequest = 0;
    drawHover();
    drawSelected();
    drawLocated();
    drawMeasure();
  };
  const schedule = () => {
    if (!frameRequest) frameRequest = requestAnimationFrame(drawAll);
  };

  addEventListener("scroll", schedule, { capture: true, passive: true });
  addEventListener("resize", schedule, { passive: true });
  hide(hoverGroup, tip, selected, selectedTag, located, locatedTag, guides);

  return {
    hover(element) {
      hovered = element;
      schedule();
    },
    select(element) {
      selection = element;
      schedule();
    },
    locate(element, label = "") {
      locatedEl = element;
      locatedLabel = label;
      schedule();
    },
    measure(element) {
      measured = element;
      schedule();
    },
    setBoxModel(enabled) {
      boxModel = enabled;
      schedule();
    },
    refresh: schedule,
    destroy() {
      cancelAnimationFrame(frameRequest);
      removeEventListener("scroll", schedule, { capture: true });
      removeEventListener("resize", schedule);
      layer.replaceChildren();
    },
  };
}
