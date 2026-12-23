import { cn } from "@unmetered/ui";
import { Minus, MoveHorizontal, Plus } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { viewUrl, type Image, type Result } from "./api";
import {
  fitZoom,
  settle,
  TILE,
  visibleTiles,
  zoomAt,
  type Place,
  type Size,
} from "./place";

/** Shows more than this many screen pixels per pixel of the result. */
const MAX_ZOOM = 4;
const STEP = 60;

/** The image, and the result on the right of a line that can be moved. */
export function Compare({
  image,
  result,
  className,
}: {
  image: Image;
  result: Result | null;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState<Size>({ width: 0, height: 0 });
  /** `null` shows all of the image, whatever the size of the window. */
  const [chosen, setChosen] = useState<Place | null>(null);
  /** From 0 to 1 of the area's width. */
  const [line, setLine] = useState(0.5);

  // The original is shown in the size of the result, so nothing jumps.
  const full = result ?? image;
  const width = full.width;
  const height = full.height;

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () =>
      setArea({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => setChosen(null), [image.id, width]);

  /** One pixel of the result is one pixel of the screen. */
  const sharp = 1 / window.devicePixelRatio;
  // A small original is shown as large as its result will be.
  const fit = fitZoom(
    { width, height },
    area,
    result ? sharp : sharp * MAX_ZOOM,
  );
  const least = Math.min(fit, sharp);
  const place = settle(
    chosen ?? { zoom: fit, x: 0, y: 0 },
    { width, height },
    area,
  );

  const move = useCallback(
    (change: (place: Place) => Place) =>
      setChosen((chosen) => {
        const size = { width, height };
        const now = settle(chosen ?? { zoom: fit, x: 0, y: 0 }, size, area);
        const next = settle(change(now), size, area);
        return Math.abs(next.zoom - fit) < 1e-9 ? null : next;
      }),
    [area, fit, height, width],
  );

  const zoomTo = useCallback(
    (zoom: (now: number) => number, point?: { x: number; y: number }) =>
      move((place) =>
        zoomAt(
          place,
          Math.min(sharp * MAX_ZOOM, Math.max(least, zoom(place.zoom))),
          point ?? { x: area.width / 2, y: area.height / 2 },
        ),
      ),
    [area, least, move, sharp],
  );

  // React listens passively, which cannot keep the page from scrolling.
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { left, top } = element.getBoundingClientRect();
      const point = { x: e.clientX - left, y: e.clientY - top };
      zoomTo((zoom) => zoom * Math.exp(-e.deltaY / 400), point);
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [zoomTo]);

  const drag = (e: PointerEvent) => {
    if (e.buttons !== 1) return;
    const { movementX, movementY } = e;
    const ratio = window.devicePixelRatio;
    move((p) => ({
      ...p,
      // Chromium reports movements in pixels of the screen.
      x: p.x + movementX / ratio,
      y: p.y + movementY / ratio,
    }));
  };
  const onKey = (e: KeyboardEvent) => {
    const steps: Record<string, [number, number]> = {
      ArrowLeft: [STEP, 0],
      ArrowRight: [-STEP, 0],
      ArrowUp: [0, STEP],
      ArrowDown: [0, -STEP],
    };
    const step = steps[e.key];
    if (step) move((p) => ({ ...p, x: p.x + step[0], y: p.y + step[1] }));
    else if (e.key === "+" || e.key === "=") zoomTo((zoom) => zoom * 1.25);
    else if (e.key === "-") zoomTo((zoom) => zoom / 1.25);
    else if (e.key === "0") setChosen(null);
    else return;
    e.preventDefault();
  };

  const at = line * area.width;
  const setLineAt = (clientX: number) => {
    const { left = 0 } = box.current?.getBoundingClientRect() ?? {};
    if (area.width)
      setLine(Math.min(1, Math.max(0, (clientX - left) / area.width)));
  };
  const onLineKey = (e: KeyboardEvent) => {
    const next = {
      ArrowLeft: line - 0.02,
      ArrowRight: line + 0.02,
      Home: 0,
      End: 1,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    setLine(Math.min(1, Math.max(0, next)));
  };

  // The small copy is enough until its pixels become visible.
  const needsTiles =
    result !== null &&
    result.fitFactor > 1 &&
    place.zoom * result.fitFactor > sharp * 1.01;

  return (
    <div className={cn("relative rounded-xl", className)}>
      <div
        ref={box}
        role="group"
        aria-label={
          result
            ? "Before and after. Arrow keys move, plus and minus zoom."
            : "Your image. Arrow keys move, plus and minus zoom."
        }
        tabIndex={0}
        onKeyDown={onKey}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={drag}
        className={cn(
          "absolute inset-0 touch-none overflow-hidden rounded-xl border border-line bg-elevated select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]",
          chosen && "cursor-grab active:cursor-grabbing",
        )}
      >
        {image.transparent && (
          <div
            className="checkerboard absolute"
            style={{
              left: place.x,
              top: place.y,
              width: width * place.zoom,
              height: height * place.zoom,
            }}
          />
        )}
        <div
          className="absolute inset-0"
          // Otherwise the original shows through a transparent result.
          style={
            result ? { clipPath: `inset(0 ${area.width - at}px 0 0)` } : {}
          }
        >
          <img
            src={viewUrl(image.id, "before")}
            alt="Before"
            draggable={false}
            className="absolute max-w-none"
            style={{
              left: place.x,
              top: place.y,
              width: width * place.zoom,
              height: height * place.zoom,
            }}
          />
        </div>
        {result && (
          <div
            className="absolute inset-0"
            style={{ clipPath: `inset(0 0 0 ${at}px)` }}
          >
            {/* Its last row and column can stand for fewer pixels. */}
            <img
              src={viewUrl(result.id, "small")}
              alt="After"
              draggable={false}
              className="absolute max-w-none"
              style={{
                left: place.x,
                top: place.y,
                width:
                  Math.ceil(width / result.fitFactor) *
                  result.fitFactor *
                  place.zoom,
                height:
                  Math.ceil(height / result.fitFactor) *
                  result.fitFactor *
                  place.zoom,
                // Where it is transparent, it must not show below the tiles.
                visibility:
                  needsTiles && image.transparent ? "hidden" : undefined,
              }}
            />
            {needsTiles &&
              visibleTiles(place, { width, height }, area).map(
                ([column, row]) => (
                  <img
                    key={`${result.id}/${column}-${row}`}
                    src={viewUrl(result.id, `${column}-${row}`)}
                    alt=""
                    draggable={false}
                    className="absolute max-w-none"
                    style={{
                      left: place.x + column * TILE * place.zoom,
                      top: place.y + row * TILE * place.zoom,
                      width: Math.min(TILE, width - column * TILE) * place.zoom,
                      height: Math.min(TILE, height - row * TILE) * place.zoom,
                    }}
                  />
                ),
              )}
          </div>
        )}
        {result && (
          <>
            <Tag className="left-3">Before</Tag>
            <Tag className="right-3">After</Tag>
            <div
              role="slider"
              tabIndex={0}
              aria-label="Line between before and after"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(line * 100)}
              aria-valuetext={`${Math.round(line * 100)}% before`}
              onKeyDown={onLineKey}
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                e.stopPropagation();
                if (e.buttons === 1) setLineAt(e.clientX);
              }}
              className="group absolute inset-y-0 w-11 -translate-x-1/2 cursor-ew-resize outline-none"
              style={{ left: at }}
            >
              <div className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.45)]" />
              <div className="absolute top-1/2 left-1/2 grid size-8 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white text-[#101217] shadow-[0_0_0_1px_rgb(0_0_0/0.45)] group-focus-visible:outline-3 group-focus-visible:outline-offset-2 group-focus-visible:outline-[var(--accent)]">
                <MoveHorizontal className="size-4" aria-hidden="true" />
              </div>
            </div>
          </>
        )}
      </div>
      {/* On the image, so that the image gets the room. */}
      <div
        role="toolbar"
        aria-label="Zoom"
        className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-0.5 rounded-full bg-[#101217]/85 p-1 text-white shadow-pop"
      >
        <ZoomButton
          label="Zoom out"
          disabled={place.zoom <= least}
          onClick={() => zoomTo((zoom) => zoom / 1.5)}
        >
          <Minus className="size-3.5" aria-hidden="true" />
        </ZoomButton>
        <span className="tabular w-11 text-center text-[12px]">
          {area.width > 0 && `${Math.round((place.zoom / sharp) * 100)}%`}
        </span>
        <ZoomButton
          label="Zoom in"
          disabled={place.zoom >= sharp * MAX_ZOOM}
          onClick={() => zoomTo((zoom) => zoom * 1.5)}
        >
          <Plus className="size-3.5" aria-hidden="true" />
        </ZoomButton>
        <span className="mx-1 h-4 w-px bg-white/25" aria-hidden="true" />
        <ZoomButton
          label="Whole image"
          pressed={!chosen}
          onClick={() => setChosen(null)}
        >
          Fit
        </ZoomButton>
        <ZoomButton
          label="100%"
          pressed={chosen !== null && Math.abs(place.zoom - sharp) < 1e-9}
          onClick={() => zoomTo(() => sharp)}
        >
          1:1
        </ZoomButton>
      </div>
    </div>
  );
}

function ZoomButton({
  label,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "grid h-7 min-w-7 place-items-center rounded-full px-2 text-[12px] font-medium transition-colors hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-[#a3e635] disabled:opacity-40 disabled:hover:bg-transparent",
        pressed && "bg-white/20",
      )}
    >
      {children}
    </button>
  );
}

function Tag({ className, children }: { className: string; children: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute top-3 rounded-full bg-[#101217]/85 px-2.5 py-1 text-[11.5px] font-medium text-white",
        className,
      )}
    >
      {children}
    </span>
  );
}
