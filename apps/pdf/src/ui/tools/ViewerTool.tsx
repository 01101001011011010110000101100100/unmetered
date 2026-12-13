import { Button, Input, Select, Spinner } from "@unmetered/ui";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Search,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { findInPieces, type PieceHit } from "../../core/search";
import { Util, type PDFDocumentProxy } from "../../pdfjs";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import { DocPicker } from "../components";
import type { OpenDoc } from "../docs";
import { SingleDoc } from "./common";

export function ViewerTool() {
  return (
    <SingleDoc verb="view" editable={false}>
      {(doc) => <Viewer key={`${doc.id}:${doc.version}`} doc={doc} />}
    </SingleDoc>
  );
}

type Zoom = "fit" | number;
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

interface PageText {
  items: { str: string; transform: number[]; width: number; height: number }[];
}
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Match {
  page: number;
  boxes: Box[];
}

/** Text items of each page, read on demand and cached per document. */
function useTextCache(proxy: PDFDocumentProxy) {
  const cache = useRef(new Map<number, Promise<PageText>>());
  return useCallback(
    (index: number) => {
      let entry = cache.current.get(index);
      if (!entry) {
        entry = proxy.getPage(index + 1).then(async (page) => {
          const content = await page.getTextContent();
          return {
            items: content.items
              .filter((i): i is TextItem => "str" in i)
              .map((i) => ({
                str: i.str,
                transform: i.transform as number[],
                width: i.width,
                height: i.height,
              })),
          };
        });
        cache.current.set(index, entry);
      }
      return entry;
    },
    [proxy],
  );
}

function boxesFor(
  text: PageText,
  hits: PieceHit[],
  viewTransform: number[],
): Box[] {
  return hits.map(({ piece, start, end }) => {
    const item = text.items[piece];
    const tx = Util.transform(viewTransform, item.transform);
    const height = Math.hypot(tx[2], tx[3]) || item.height;
    const len = Math.max(1, item.str.length);
    return {
      x: tx[4] + (item.width * start) / len,
      y: tx[5] - height,
      w: Math.max(2, (item.width * (end - start)) / len),
      h: height * 1.15,
    };
  });
}

function PageView({
  proxy,
  index,
  scale,
  size,
  matches,
  current,
}: {
  proxy: PDFDocumentProxy;
  index: number;
  scale: number;
  size: { width: number; height: number };
  matches: Match[];
  current: Match | null;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const [rendering, setRendering] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(
      (e) => setVisible(e.some((x) => x.isIntersecting)),
      { rootMargin: "600px 0px" },
    );
    if (holder.current) observer.observe(holder.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const target = canvas.current;
    if (!visible || !target) {
      if (target) target.width = target.height = 0;
      return;
    }
    let task: { cancel(): void; promise: Promise<void> } | null = null;
    let live = true;
    setRendering(true);
    void proxy.getPage(index + 1).then((page) => {
      if (!live) return;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const viewport = page.getViewport({ scale: scale * ratio });
      target.width = Math.floor(viewport.width);
      target.height = Math.floor(viewport.height);
      const context = target.getContext("2d", { alpha: false });
      if (!context) return;
      task = page.render({
        canvasContext: context,
        canvas: target,
        viewport,
      } as Parameters<typeof page.render>[0]);
      task.promise.then(
        () => live && setRendering(false),
        () => undefined,
      );
    });
    return () => {
      live = false;
      task?.cancel();
    };
  }, [visible, proxy, index, scale]);
  const width = size.width * scale;
  const height = size.height * scale;
  return (
    <div
      ref={holder}
      data-page={index + 1}
      className="relative mx-auto bg-white shadow-[0_1px_3px_rgba(0,0,0,0.2)]"
      style={{ width, height }}
      aria-label={`Page ${index + 1}`}
      role="img"
    >
      <canvas ref={canvas} className="absolute inset-0 size-full" />
      {visible && rendering && (
        <div className="absolute inset-0 grid place-items-center">
          <Spinner label={`Rendering page ${index + 1}`} />
        </div>
      )}
      {matches.map((m, mi) =>
        m.boxes.map((b, bi) => (
          <span
            key={`${mi}-${bi}`}
            className="pointer-events-none absolute rounded-[2px] mix-blend-multiply"
            style={{
              left: b.x * scale,
              top: b.y * scale,
              width: b.w * scale,
              height: b.h * scale,
              background:
                m === current ? "rgba(249,115,22,0.6)" : "rgba(250,204,21,0.5)",
            }}
          />
        )),
      )}
    </div>
  );
}

function Viewer({ doc }: { doc: OpenDoc }) {
  const proxy = doc.proxy!;
  const scroller = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<Zoom>("fit");
  const [containerWidth, setContainerWidth] = useState(800);
  const [sizes, setSizes] = useState<{ width: number; height: number }[]>([]);
  const [pageInput, setPageInput] = useState("1");
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<Match[]>([]);
  const [searching, setSearching] = useState(false);
  const [currentMatch, setCurrentMatch] = useState(0);
  const textOf = useTextCache(proxy);
  const ids = { page: useId(), zoom: useId(), search: useId() };

  // Page sizes: first page immediately, the rest in the background.
  useEffect(() => {
    let live = true;
    void (async () => {
      const first = (await proxy.getPage(1)).getViewport({ scale: 1 });
      const list = Array.from({ length: doc.pageCount }, () => ({
        width: first.width,
        height: first.height,
      }));
      if (live) setSizes([...list]);
      for (let i = 1; i < doc.pageCount && live; i++) {
        const view = (await proxy.getPage(i + 1)).getViewport({ scale: 1 });
        list[i] = { width: view.width, height: view.height };
        if (i % 50 === 0 || i === doc.pageCount - 1) setSizes([...list]);
      }
    })();
    return () => {
      live = false;
    };
  }, [proxy, doc.pageCount]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(() =>
      setContainerWidth(el.clientWidth),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const maxWidth = sizes.reduce((m, s) => Math.max(m, s.width), 1);
  const scale =
    zoom === "fit"
      ? Math.max(
          0.2,
          Math.min(4, Math.min(1000, containerWidth - 48) / maxWidth),
        )
      : zoom;

  const goTo = useCallback((page: number) => {
    const el = scroller.current?.querySelector<HTMLElement>(
      `[data-page="${page}"]`,
    );
    el?.scrollIntoView({ block: "start" });
  }, []);

  // Track the current page while scrolling.
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const middle = el.scrollTop + el.clientHeight / 3;
    let top = 16;
    for (let i = 0; i < sizes.length; i++) {
      top += sizes[i].height * scale + 16;
      if (top > middle) {
        setPageInput(String(i + 1));
        return;
      }
    }
  };

  // Search, debounced; cancelled when the query changes.
  useEffect(() => {
    const q = query.trim();
    setMatches([]);
    setCurrentMatch(0);
    if (q.length < 2) return;
    let live = true;
    const timer = setTimeout(async () => {
      setSearching(true);
      const found: Match[] = [];
      for (let i = 0; i < doc.pageCount && live && found.length < 2000; i++) {
        const text = await textOf(i);
        const hits = findInPieces(text.items, q);
        if (!hits.length) continue;
        const page = await proxy.getPage(i + 1);
        const transform = page.getViewport({ scale: 1 }).transform;
        for (const h of hits)
          found.push({ page: i, boxes: boxesFor(text, h, transform) });
        if (live) setMatches([...found]);
      }
      if (live) setSearching(false);
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
      setSearching(false);
    };
  }, [query, doc.pageCount, proxy, textOf]);

  const current = matches[currentMatch] ?? null;
  useEffect(() => {
    if (!current) return;
    const page = scroller.current?.querySelector<HTMLElement>(
      `[data-page="${current.page + 1}"]`,
    );
    const box = current.boxes[0];
    if (page && box && scroller.current)
      scroller.current.scrollTo({
        top: page.offsetTop + box.y * scale - scroller.current.clientHeight / 3,
      });
  }, [current, scale]);

  const byPage = useMemo(() => {
    const map = new Map<number, Match[]>();
    for (const m of matches) map.set(m.page, [...(map.get(m.page) ?? []), m]);
    return map;
  }, [matches]);

  const step = (dir: 1 | -1) =>
    setCurrentMatch((i) =>
      matches.length ? (i + dir + matches.length) % matches.length : 0,
    );
  const zoomBy = (dir: 1 | -1) => {
    const now = scale;
    const next =
      dir > 0
        ? ZOOMS.find((z) => z > now + 0.01)
        : [...ZOOMS].reverse().find((z) => z < now - 0.01);
    if (next) setZoom(next);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-panel px-3 py-2">
        <div className="w-full max-w-[260px] [&_label]:sr-only">
          <DocPicker />
        </div>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Previous page"
          onClick={() => goTo(Math.max(1, Number(pageInput) - 1))}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <form
          className="flex items-center gap-1 text-[12.5px]"
          onSubmit={(e) => {
            e.preventDefault();
            goTo(Math.max(1, Math.min(doc.pageCount, Number(pageInput) || 1)));
          }}
        >
          <label htmlFor={ids.page} className="sr-only">
            Page number
          </label>
          <Input
            id={ids.page}
            className="h-7 w-14 text-center"
            inputMode="numeric"
            value={pageInput}
            onChange={(e) => setPageInput(e.target.value)}
          />
          <span className="text-muted">/ {doc.pageCount}</span>
        </form>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Next page"
          onClick={() => goTo(Math.min(doc.pageCount, Number(pageInput) + 1))}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
        <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Zoom out"
          onClick={() => zoomBy(-1)}
        >
          <ZoomOut aria-hidden="true" />
        </Button>
        <label htmlFor={ids.zoom} className="sr-only">
          Zoom
        </label>
        <Select
          id={ids.zoom}
          className="h-7 w-[112px]"
          value={String(zoom)}
          onChange={(e) =>
            setZoom(e.target.value === "fit" ? "fit" : Number(e.target.value))
          }
        >
          <option value="fit">Fit width</option>
          {ZOOMS.map((z) => (
            <option key={z} value={z}>
              {Math.round(z * 100)}%
            </option>
          ))}
          {zoom !== "fit" && !ZOOMS.includes(zoom) && (
            <option value={zoom}>{Math.round(zoom * 100)}%</option>
          )}
        </Select>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Zoom in"
          onClick={() => zoomBy(1)}
        >
          <ZoomIn aria-hidden="true" />
        </Button>
        <div className="ml-auto flex min-w-[220px] flex-1 items-center gap-1 sm:flex-none">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-subtle"
              aria-hidden="true"
            />
            <label htmlFor={ids.search} className="sr-only">
              Search text
            </label>
            <Input
              id={ids.search}
              type="search"
              className="h-7 pl-7"
              placeholder="Search text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  step(e.shiftKey ? -1 : 1);
                }
              }}
            />
          </div>
          <span
            className="min-w-[64px] text-right text-[12px] tabular text-muted"
            role="status"
            aria-live="polite"
          >
            {query.trim().length < 2
              ? ""
              : searching && !matches.length
                ? "Searching…"
                : matches.length
                  ? `${currentMatch + 1} of ${matches.length}${searching ? "+" : ""}`
                  : "No matches"}
          </span>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Previous match"
            disabled={!matches.length}
            onClick={() => step(-1)}
          >
            <ChevronUp aria-hidden="true" />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Next match"
            disabled={!matches.length}
            onClick={() => step(1)}
          >
            <ChevronDown aria-hidden="true" />
          </Button>
        </div>
      </div>
      <div
        ref={scroller}
        onScroll={onScroll}
        className="min-h-0 flex-1 overflow-auto bg-elevated"
        tabIndex={0}
        aria-label="Document pages"
      >
        <div className="flex flex-col gap-4 p-4">
          {sizes.map((size, i) => (
            <PageView
              key={i}
              proxy={proxy}
              index={i}
              scale={scale}
              size={size}
              matches={byPage.get(i) ?? []}
              current={current}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
