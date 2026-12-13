/**
 * Inspect mode. A transparent "glass" layer in our shadow root covers the
 * page while inspecting, like browser DevTools: the page never receives the
 * pointer, so its :hover styles, tooltips and click handlers stay inactive and
 * computed styles are the element's resting styles. The element under the
 * pointer is found with elementsFromPoint (descending into open shadow roots).
 * Wheel events are forwarded so scrollable areas still scroll.
 *
 * Keys (window, capture): Escape stops, arrows walk the tree.
 */
export interface PickerCallbacks {
  host: Element;
  glass: HTMLElement;
  isOwn(event: Event): boolean;
  hover(element: Element | null): void;
  pick(element: Element): void;
  measure(element: Element | null): void;
  exit(): void;
  navigate(direction: "parent" | "child" | "prev" | "next"): void;
}

const ARROWS: Record<string, "parent" | "child" | "prev" | "next"> = {
  ArrowUp: "parent",
  ArrowDown: "child",
  ArrowLeft: "prev",
  ArrowRight: "next",
};

/** Deepest page element at a point, ignoring our own host. */
export function elementAt(x: number, y: number, host: Element): Element | null {
  let element =
    document.elementsFromPoint(x, y).find((e) => e !== host) ?? null;
  // Descend into open shadow roots (closed ones cannot be read).
  for (let depth = 0; element?.shadowRoot && depth < 10; depth++) {
    const inner = element.shadowRoot
      .elementsFromPoint(x, y)
      .find((e) => e !== element && element!.shadowRoot!.contains(e));
    if (!inner) break;
    element = inner;
  }
  if (element === document.documentElement) return null;
  return element;
}

function scrollableAncestor(
  start: Element | null,
  dx: number,
  dy: number,
): Element | null {
  for (
    let el = start;
    el && el !== document.body && el !== document.documentElement;
    el = el.parentElement
  ) {
    const style = getComputedStyle(el);
    const canY =
      /(auto|scroll|overlay)/.test(style.overflowY) &&
      el.scrollHeight > el.clientHeight;
    const canX =
      /(auto|scroll|overlay)/.test(style.overflowX) &&
      el.scrollWidth > el.clientWidth;
    if ((dy !== 0 && canY) || (dx !== 0 && canX)) return el;
  }
  return null;
}

export function createPicker(callbacks: PickerCallbacks) {
  const { glass, host } = callbacks;
  let active = false;
  let pending: { x: number; y: number; alt: boolean } | null = null;
  let frame = 0;

  const flush = () => {
    frame = 0;
    if (!pending) return;
    const { x, y, alt } = pending;
    pending = null;
    const element = elementAt(x, y, host);
    if (alt) callbacks.measure(element);
    else {
      callbacks.measure(null);
      callbacks.hover(element);
    }
  };

  const onMove = (event: PointerEvent) => {
    pending = { x: event.clientX, y: event.clientY, alt: event.altKey };
    if (!frame) frame = requestAnimationFrame(flush);
  };

  const onDown = (event: PointerEvent) => {
    // No focus change or text selection on the page.
    event.preventDefault();
  };

  const onClick = (event: MouseEvent) => {
    event.preventDefault();
    if (event.button !== 0) return;
    const element = elementAt(event.clientX, event.clientY, host);
    if (element) callbacks.pick(element);
  };

  const onWheel = (event: WheelEvent) => {
    const target = scrollableAncestor(
      elementAt(event.clientX, event.clientY, host),
      event.deltaX,
      event.deltaY,
    );
    const scale =
      event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1;
    if (target)
      target.scrollBy({
        left: event.deltaX * scale,
        top: event.deltaY * scale,
      });
    else scrollBy({ left: event.deltaX * scale, top: event.deltaY * scale });
    event.preventDefault();
    if (pending === null) {
      pending = { x: event.clientX, y: event.clientY, alt: event.altKey };
      if (!frame) frame = requestAnimationFrame(flush);
    }
  };

  const onLeave = () => callbacks.hover(null);

  const onKey = (event: KeyboardEvent) => {
    if (callbacks.isOwn(event)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      callbacks.exit();
      return;
    }
    const direction = ARROWS[event.key];
    if (
      direction &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      callbacks.navigate(direction);
    }
  };

  const onAltUp = (event: KeyboardEvent) => {
    if (event.key === "Alt") callbacks.measure(null);
  };

  glass.addEventListener("pointermove", onMove, { passive: true });
  glass.addEventListener("pointerdown", onDown);
  glass.addEventListener("click", onClick);
  glass.addEventListener("auxclick", (event) => event.preventDefault());
  glass.addEventListener("wheel", onWheel, { passive: false });
  glass.addEventListener("pointerleave", onLeave);
  glass.hidden = true;

  return {
    get active() {
      return active;
    },
    start() {
      if (active) return;
      active = true;
      glass.hidden = false;
      addEventListener("keydown", onKey, { capture: true });
      addEventListener("keyup", onAltUp, { capture: true });
    },
    stop() {
      if (!active) return;
      active = false;
      glass.hidden = true;
      removeEventListener("keydown", onKey, { capture: true });
      removeEventListener("keyup", onAltUp, { capture: true });
      cancelAnimationFrame(frame);
      frame = 0;
      pending = null;
      callbacks.hover(null);
      callbacks.measure(null);
    },
  };
}
