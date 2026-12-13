import { useRef } from "react";
import { cn } from "./primitives";

export interface WidthBounds {
  min: number;
  max: number;
  default: number;
}

/** Clamps a width to bounds; non-finite values fall back to the default. */
export function clampToBounds(value: number, bounds: WidthBounds): number {
  if (!Number.isFinite(value)) return bounds.default;
  return Math.round(Math.min(bounds.max, Math.max(bounds.min, value)));
}

/**
 * A vertical drag handle on one edge of a resizable panel. Drag it, or focus
 * it and use the arrow keys (Shift for larger steps, Home/End for the limits,
 * Enter or double-click to reset). `onPreview` fires while dragging;
 * `onCommit` fires once on release, so callers can save only the final width.
 */
export function ResizeHandle({
  edge,
  width,
  bounds,
  maxWidth = bounds.max,
  label = "Resize panel",
  onPreview,
  onCommit,
  className,
}: {
  /** The panel edge the handle sits on. */
  edge: "left" | "right";
  width: number;
  bounds: WidthBounds;
  /** Upper limit for this layout (for example, the viewport); defaults to bounds.max. */
  maxWidth?: number;
  label?: string;
  onPreview: (width: number) => void;
  onCommit: (width: number) => void;
  className?: string;
}) {
  const start = useRef<{ x: number; width: number } | null>(null);
  const latest = useRef(width);
  // Moving the edge away from the panel widens it.
  const direction = edge === "right" ? 1 : -1;
  const max = Math.max(bounds.min, Math.min(bounds.max, maxWidth));
  const fit = (value: number) => Math.min(max, clampToBounds(value, bounds));
  const finish = () => {
    if (!start.current) return;
    start.current = null;
    onCommit(latest.current);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={bounds.min}
      aria-valuemax={max}
      aria-valuenow={Math.round(width)}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = { x: event.clientX, width };
        latest.current = width;
      }}
      onPointerMove={(event) => {
        if (!start.current) return;
        latest.current = fit(
          start.current.width + (event.clientX - start.current.x) * direction,
        );
        onPreview(latest.current);
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
      onDoubleClick={() => onCommit(fit(bounds.default))}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 80 : 20;
        let next: number | null = null;
        if (event.key === "ArrowLeft") next = width - step * direction;
        else if (event.key === "ArrowRight") next = width + step * direction;
        else if (event.key === "Home") next = bounds.min;
        else if (event.key === "End") next = max;
        else if (event.key === "Enter") next = bounds.default;
        if (next === null) return;
        event.preventDefault();
        event.stopPropagation();
        onCommit(fit(next));
      }}
      className={cn(
        "group absolute top-0 bottom-0 z-20 flex w-2 cursor-ew-resize touch-none items-center justify-center outline-none",
        edge === "left" ? "left-0" : "right-0",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="h-10 w-1 rounded-full bg-line-strong opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:bg-[var(--ring)] group-focus-visible:opacity-100 group-active:bg-[var(--accent)] group-active:opacity-100"
      />
    </div>
  );
}
