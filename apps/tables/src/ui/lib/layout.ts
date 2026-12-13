import { clampToBounds, type WidthBounds } from "@unmetered/ui";
import { useCallback, useEffect, useState } from "react";

/** Resizable panes. Widths are layout preferences only; no page data. */
export const PANES = {
  /** Saved-tables sidebar in the workspace. */
  sidebar: { min: 200, max: 480, default: 264 },
  /** "On this page" list in the popup (the popup itself is 800px). */
  candidates: { min: 200, max: 400, default: 248 },
} as const satisfies Record<string, WidthBounds>;

export type Pane = keyof typeof PANES;

export const SIDEBAR_PRESETS = [
  { id: "compact", label: "Compact", width: 220 },
  { id: "default", label: "Default", width: PANES.sidebar.default },
  { id: "wide", label: "Wide", width: 360 },
] as const;

const KEY = "unmetered-tables-layout";
const EVENT = "unmetered-tables-layout";

type Widths = Partial<Record<Pane, number>>;

/** Reads stored widths, ignoring anything malformed. */
export function parseLayout(raw: string | null): Widths {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return {};
    const out: Widths = {};
    for (const pane of Object.keys(PANES) as Pane[]) {
      const width = (value as Record<string, unknown>)[pane];
      if (typeof width === "number")
        out[pane] = clampToBounds(width, PANES[pane]);
    }
    return out;
  } catch {
    return {};
  }
}

function read(pane: Pane): number {
  try {
    return (
      parseLayout(window.localStorage.getItem(KEY))[pane] ?? PANES[pane].default
    );
  } catch {
    return PANES[pane].default;
  }
}

function write(pane: Pane, width: number) {
  try {
    const current = parseLayout(window.localStorage.getItem(KEY));
    current[pane] = clampToBounds(width, PANES[pane]);
    window.localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Storage unavailable: the width still applies until the page closes.
  }
  window.dispatchEvent(new CustomEvent(EVENT));
}

/** A pane's saved width, kept in sync across this page and other tabs. */
export function usePaneWidth(pane: Pane): [number, (width: number) => void] {
  const [width, setWidth] = useState(() => read(pane));
  useEffect(() => {
    const sync = () => setWidth(read(pane));
    const onStorage = (event: StorageEvent) => {
      if (event.key === KEY) sync();
    };
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, [pane]);
  const update = useCallback(
    (next: number) => {
      setWidth(clampToBounds(next, PANES[pane]));
      write(pane, next);
    },
    [pane],
  );
  return [width, update];
}

/** Window width, for limiting panes on narrow windows. */
export function useViewportWidth(): number {
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return width;
}
