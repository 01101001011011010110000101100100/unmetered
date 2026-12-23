/** Where an image lies inside the area that shows it, in CSS pixels. */
export interface Place {
  /** CSS pixels per pixel of the result. */
  zoom: number;
  x: number;
  y: number;
}
export interface Size {
  width: number;
  height: number;
}

/** The result is cut into squares of this size. Also in the engine. */
export const TILE = 1024;

/** All of the image, never enlarged further. */
export const fitZoom = (image: Size, area: Size, full: number) =>
  Math.min(area.width / image.width, area.height / image.height, full);

/** Centers what is smaller than the area and leaves no gap otherwise. */
export function settle({ zoom, x, y }: Place, image: Size, area: Size): Place {
  const along = (at: number, length: number, room: number) =>
    length <= room
      ? (room - length) / 2
      : Math.min(0, Math.max(room - length, at));
  return {
    zoom,
    x: along(x, image.width * zoom, area.width),
    y: along(y, image.height * zoom, area.height),
  };
}

/** Zooms so that the point of the area stays on the same detail. */
export function zoomAt(
  place: Place,
  zoom: number,
  point: { x: number; y: number },
): Place {
  const ratio = zoom / place.zoom;
  return {
    zoom,
    x: point.x - (point.x - place.x) * ratio,
    y: point.y - (point.y - place.y) * ratio,
  };
}

/** The squares that can be seen, as [column, row]. */
export function visibleTiles(
  { zoom, x, y }: Place,
  image: Size,
  area: Size,
): [number, number][] {
  const range = (at: number, room: number, length: number) => {
    const first = Math.max(0, Math.floor(-at / zoom / TILE));
    const end = Math.min(length, (room - at) / zoom);
    const result = [];
    for (let i = first; i * TILE < end; i++) result.push(i);
    return result;
  };
  const columns = range(x, area.width, image.width);
  return range(y, area.height, image.height).flatMap((row) =>
    columns.map((column): [number, number] => [column, row]),
  );
}
