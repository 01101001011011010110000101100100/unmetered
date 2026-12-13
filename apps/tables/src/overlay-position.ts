export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Tall tables need only a useful visible portion, not their entire height. */
export function needsScroll(rect: Rect, bounds: Rect): boolean {
  const width = Math.max(
    0,
    Math.min(rect.right, bounds.right) - Math.max(rect.left, bounds.left),
  );
  const height = Math.max(
    0,
    Math.min(rect.bottom, bounds.bottom) - Math.max(rect.top, bounds.top),
  );
  return (
    width < Math.min(100, (rect.right - rect.left) / 2) ||
    height < Math.min(120, (rect.bottom - rect.top) / 2)
  );
}

/** Keep the toolbar within the visible viewport, preferring the space above. */
export function toolbarPosition(
  rect: Rect,
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number,
) {
  const x = Math.max(4, Math.min(rect.left, viewportWidth - width - 4));
  const preferredY =
    rect.top >= height + 8 ? rect.top - height - 4 : rect.bottom + 4;
  const y = Math.max(4, Math.min(preferredY, viewportHeight - height - 4));
  return { x, y };
}
