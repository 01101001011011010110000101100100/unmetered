export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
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
