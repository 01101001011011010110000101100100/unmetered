import { Button, cn, Input, Select, Tip } from "@unmetered/ui";
import {
  ChevronLeft,
  ChevronRight,
  Circle,
  Highlighter,
  ImagePlus,
  Minus,
  MousePointer2,
  PenLine,
  Square,
  Trash2,
  Type,
} from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { plural } from "../../core/format";
import type { Rect } from "../../core/geometry";
import { outputName } from "../../core/naming";
import { isWinAnsi, splitLines } from "../../core/winansi";
import { PdfError } from "../../pdf/errors";
import {
  FIRST_BASELINE,
  LINE_HEIGHT,
  type EditItem,
  type FontId,
  type PageEdits,
} from "../../pdf/stamp";
import { runJob } from "../../worker/client";
import {
  DocPicker,
  Field,
  FileButton,
  IMAGE_ACCEPT,
  Note,
  PageThumb,
  Panel,
  ToolLayout,
} from "../components";
import type { OpenDoc } from "../docs";
import { MIME } from "../lib/download";
import { normalizeImage, textToPng } from "../lib/images";
import { CSS_FONTS, measureText, usePageSize } from "../PagePreview";
import { SingleDoc, useOutput } from "./common";
import { SignatureDialog, type SignatureImage } from "./SignatureDialog";

export function EditTool() {
  return (
    <SingleDoc verb="edit and sign">
      {(doc) => <Editor key={`${doc.id}:${doc.version}`} doc={doc} />}
    </SingleDoc>
  );
}

type ToolName = "select" | "text" | "highlight" | "rect" | "ellipse" | "line";
type Item = { id: string; page: number } & (
  | {
      type: "text";
      box: Rect;
      text: string;
      size: number;
      color: string;
      font: FontId;
      opacity: number;
    }
  | {
      type: "image";
      box: Rect;
      bytes: Uint8Array;
      url: string;
      label: string;
      opacity: number;
    }
  | { type: "highlight"; box: Rect; color: string; opacity: number }
  | {
      type: "rect" | "ellipse";
      box: Rect;
      stroke: string;
      fill: string | null;
      strokeWidth: number;
      opacity: number;
    }
  | {
      type: "line";
      from: { x: number; y: number };
      to: { x: number; y: number };
      color: string;
      strokeWidth: number;
      opacity: number;
    }
);

let itemCounter = 0;
const nextItemId = () => `it${++itemCounter}`;

function textBox(
  item: { text: string; size: number; font: FontId },
  x: number,
  y: number,
): Rect {
  const lines = splitLines(item.text);
  const width =
    Math.max(20, ...lines.map((l) => measureText(l, item.size, item.font))) + 2;
  return {
    x,
    y,
    width,
    height: Math.max(1, lines.length) * item.size * LINE_HEIGHT,
  };
}

const TOOLS: { id: ToolName; label: string; key: string; icon: typeof Type }[] =
  [
    { id: "select", label: "Select and move", key: "V", icon: MousePointer2 },
    { id: "text", label: "Text", key: "T", icon: Type },
    { id: "highlight", label: "Highlight", key: "H", icon: Highlighter },
    { id: "rect", label: "Rectangle", key: "R", icon: Square },
    { id: "ellipse", label: "Ellipse", key: "E", icon: Circle },
    { id: "line", label: "Line", key: "L", icon: Minus },
  ];

function Editor({ doc }: { doc: OpenDoc }) {
  const [page, setPage] = useState(0);
  const [tool, setTool] = useState<ToolName>("select");
  const [items, setItems] = useState<Item[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<{
    start: { x: number; y: number };
    end: { x: number; y: number };
  } | null>(null);
  const [signing, setSigning] = useState(false);
  const [width, setWidth] = useState(760);
  const [style, setStyle] = useState({
    color: "#1d4ed8",
    size: 14,
    font: "helvetica" as FontId,
    stroke: "#dc2626",
    strokeWidth: 2,
    highlight: "#facc15",
  });
  const holder = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    id: string;
    mode: "move" | "resize";
    origin: { x: number; y: number };
    start: Item;
  } | null>(null);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const size = usePageSize(doc, page);
  const { job, setOutput, footer } = useOutput();
  const ids = {
    text: useId(),
    font: useId(),
    size: useId(),
    color: useId(),
    opacity: useId(),
    stroke: useId(),
    fill: useId(),
    width: useId(),
  };

  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const observer = new ResizeObserver(() =>
      setWidth(Math.max(280, Math.min(980, el.clientWidth - 8))),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Revoke the object URLs of placed images when the editor closes.
  const latestItems = useRef(items);
  latestItems.current = items;
  useEffect(
    () => () =>
      latestItems.current.forEach(
        (i) => i.type === "image" && URL.revokeObjectURL(i.url),
      ),
    [],
  );

  const scale = size ? width / size.width : 1;
  const pageItems = items.filter((i) => i.page === page);
  const selected = items.find((i) => i.id === selectedId) ?? null;

  const update = (id: string, patch: Partial<Item>) => {
    setItems((current) =>
      current.map((i) => (i.id === id ? ({ ...i, ...patch } as Item) : i)),
    );
    setOutput(null);
  };
  const add = (item: Item) => {
    setItems((current) => [...current, item]);
    setSelectedId(item.id);
    setOutput(null);
  };
  const removeSelected = () => {
    if (!selected) return;
    if (selected.type === "image") URL.revokeObjectURL(selected.url);
    setItems((current) => current.filter((i) => i.id !== selected.id));
    setSelectedId(null);
    setOutput(null);
  };

  const toPoint = (e: { clientX: number; clientY: number }) => {
    const rect = overlay.current!.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) / scale,
      y: (e.clientY - rect.top) / scale,
    };
  };
  const clampBox = (box: Rect): Rect => {
    if (!size) return box;
    return {
      ...box,
      x: Math.max(-box.width + 8, Math.min(size.width - 8, box.x)),
      y: Math.max(-box.height + 8, Math.min(size.height - 8, box.y)),
    };
  };

  const create = (
    start: { x: number; y: number },
    end: { x: number; y: number },
  ) => {
    const x = Math.min(start.x, end.x);
    const y = Math.min(start.y, end.y);
    let w = Math.abs(end.x - start.x);
    let h = Math.abs(end.y - start.y);
    const tiny = w < 4 && h < 4;
    const id = nextItemId();
    if (tool === "text") {
      const base = { text: "Your text", size: style.size, font: style.font };
      add({
        id,
        page,
        type: "text",
        ...base,
        box: textBox(base, start.x, start.y),
        color: style.color,
        opacity: 1,
      });
      setTimeout(() => textArea.current?.select(), 0);
    } else if (tool === "line") {
      add({
        id,
        page,
        type: "line",
        from: start,
        to: tiny ? { x: start.x + 120, y: start.y } : end,
        color: style.stroke,
        strokeWidth: style.strokeWidth,
        opacity: 1,
      });
    } else {
      if (tiny) {
        w = tool === "highlight" ? 140 : 120;
        h = tool === "highlight" ? 16 : 70;
      }
      const box = {
        x: tiny ? start.x : x,
        y: tiny ? start.y : y,
        width: w,
        height: h,
      };
      if (tool === "highlight")
        add({
          id,
          page,
          type: "highlight",
          box,
          color: style.highlight,
          opacity: 0.45,
        });
      else if (tool === "rect" || tool === "ellipse")
        add({
          id,
          page,
          type: tool,
          box,
          stroke: style.stroke,
          fill: null,
          strokeWidth: style.strokeWidth,
          opacity: 1,
        });
    }
    setTool("select");
  };

  const placeImage = (
    image: SignatureImage,
    label: string,
    maxWidth: number,
  ) => {
    if (!size) return;
    const width = Math.min(maxWidth, size.width * 0.6);
    const height = (image.height / image.width) * width;
    const url = URL.createObjectURL(new Blob([image.bytes as BlobPart]));
    add({
      id: nextItemId(),
      page,
      type: "image",
      bytes: image.bytes,
      url,
      label,
      opacity: 1,
      box: {
        x: (size.width - width) / 2,
        y: (size.height - height) / 2,
        width,
        height,
      },
    });
    setTool("select");
  };

  const onOverlayDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (tool === "select") {
      setSelectedId(null);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = toPoint(e);
    setDraft({ start: p, end: p });
  };
  const onOverlayMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (draft) setDraft({ ...draft, end: toPoint(e) });
    const d = drag.current;
    if (!d) return;
    const p = toPoint(e);
    const dx = p.x - d.origin.x;
    const dy = p.y - d.origin.y;
    const s = d.start;
    if (s.type === "line") {
      if (d.mode === "move")
        update(s.id, {
          from: { x: s.from.x + dx, y: s.from.y + dy },
          to: { x: s.to.x + dx, y: s.to.y + dy },
        } as Partial<Item>);
      else
        update(s.id, {
          to: { x: s.to.x + dx, y: s.to.y + dy },
        } as Partial<Item>);
      return;
    }
    if (d.mode === "move")
      update(s.id, {
        box: clampBox({ ...s.box, x: s.box.x + dx, y: s.box.y + dy }),
      } as Partial<Item>);
    else if (s.type === "text") {
      const ratio = Math.max(0.2, (s.box.width + dx) / s.box.width);
      const sizePt = Math.max(4, Math.min(200, Math.round(s.size * ratio)));
      update(s.id, {
        size: sizePt,
        box: textBox({ ...s, size: sizePt }, s.box.x, s.box.y),
      } as Partial<Item>);
    } else if (s.type === "image") {
      const w = Math.max(8, s.box.width + dx);
      update(s.id, {
        box: { ...s.box, width: w, height: (s.box.height / s.box.width) * w },
      } as Partial<Item>);
    } else
      update(s.id, {
        box: {
          ...s.box,
          width: Math.max(4, s.box.width + dx),
          height: Math.max(4, s.box.height + dy),
        },
      } as Partial<Item>);
  };
  const onOverlayUp = () => {
    if (draft) {
      create(draft.start, draft.end);
      setDraft(null);
    }
    drag.current = null;
  };

  const startDrag = (
    e: ReactPointerEvent,
    item: Item,
    mode: "move" | "resize",
  ) => {
    if (tool !== "select" || e.button !== 0) return;
    e.stopPropagation();
    overlay.current?.setPointerCapture(e.pointerId);
    setSelectedId(item.id);
    drag.current = { id: item.id, mode, origin: toPoint(e), start: item };
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable]")) return;
    if (selected && (e.key === "Delete" || e.key === "Backspace")) {
      e.preventDefault();
      removeSelected();
    } else if (selected && e.key.startsWith("Arrow")) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const dx =
        e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
      const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
      if (selected.type === "line")
        update(selected.id, {
          from: { x: selected.from.x + dx, y: selected.from.y + dy },
          to: { x: selected.to.x + dx, y: selected.to.y + dy },
        } as Partial<Item>);
      else
        update(selected.id, {
          box: {
            ...selected.box,
            x: selected.box.x + dx,
            y: selected.box.y + dy,
          },
        } as Partial<Item>);
    } else if (e.key === "Escape") {
      setSelectedId(null);
      setTool("select");
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      const t = TOOLS.find((x) => x.key.toLowerCase() === e.key.toLowerCase());
      if (t) setTool(t.id);
    }
  };

  const apply = async () => {
    const result = await job.run(
      "Applying changes",
      async ({ signal, progress }) => {
        const edits: PageEdits[] = [];
        for (const p of [...new Set(items.map((i) => i.page))].sort(
          (a, b) => a - b,
        )) {
          const list: EditItem[] = [];
          for (const item of items.filter((i) => i.page === p)) {
            if (signal.aborted) throw new PdfError("cancelled");
            const { id: _id, page: _page, ...rest } = item;
            void _id;
            void _page;
            if (rest.type === "text") {
              if (!rest.text.trim()) continue;
              if (isWinAnsi(rest.text)) list.push(rest);
              else {
                // Standard fonts cannot draw this script: place it as an image.
                const bytes = await textToPng(rest.text, {
                  size: rest.size,
                  color: rest.color,
                  font: `${CSS_FONTS[rest.font].weight} ${rest.size}px ${CSS_FONTS[rest.font].family}`.replace(
                    /^\d+ \d+px /,
                    "",
                  ),
                  width: rest.box.width + 4,
                  height: rest.box.height + rest.size * 0.3,
                  lineHeight: LINE_HEIGHT,
                  firstBaseline: FIRST_BASELINE,
                });
                list.push({
                  type: "image",
                  bytes,
                  opacity: rest.opacity,
                  box: {
                    ...rest.box,
                    width: rest.box.width + 4,
                    height: rest.box.height + rest.size * 0.3,
                  },
                });
              }
            } else if (rest.type === "image")
              list.push({
                type: "image",
                bytes: rest.bytes,
                box: rest.box,
                opacity: rest.opacity,
              });
            else if (rest.type === "rect" || rest.type === "ellipse")
              list.push({
                type: rest.type,
                box: rest.box,
                stroke: rest.stroke,
                fill: rest.fill ?? undefined,
                strokeWidth: rest.strokeWidth,
                opacity: rest.opacity,
              });
            else if (rest.type === "highlight" || rest.type === "line")
              list.push(rest);
          }
          if (list.length) edits.push({ page: p, items: list });
        }
        return runJob(
          "edits",
          { bytes: doc.bytes, edits },
          { signal, onProgress: progress },
        );
      },
    );
    if (result)
      setOutput({
        name: outputName(doc.name, "edited", "pdf"),
        bytes: result,
        type: MIME.pdf,
        detail: plural(items.length, "change"),
      });
  };

  const draftRect = draft && {
    x: Math.min(draft.start.x, draft.end.x),
    y: Math.min(draft.start.y, draft.end.y),
    width: Math.abs(draft.end.x - draft.start.x),
    height: Math.abs(draft.end.y - draft.start.y),
  };

  const renderItem = (item: Item) => {
    const isSel = item.id === selectedId;
    const common = {
      key: item.id,
      role: "button",
      tabIndex: 0,
      "aria-label":
        item.type === "text"
          ? `Text: ${item.text}`
          : item.type === "image"
            ? item.label
            : item.type,
      "aria-pressed": isSel,
      onFocus: () => setSelectedId(item.id),
      onPointerDown: (e: ReactPointerEvent) => startDrag(e, item, "move"),
    };
    if (item.type === "line") {
      const minX = Math.min(item.from.x, item.to.x);
      const minY = Math.min(item.from.y, item.to.y);
      return (
        <svg
          {...common}
          className={cn(
            "absolute overflow-visible outline-none",
            tool === "select" && "cursor-move",
          )}
          style={{
            left: minX * scale,
            top: minY * scale,
            width: Math.max(1, Math.abs(item.to.x - item.from.x) * scale),
            height: Math.max(1, Math.abs(item.to.y - item.from.y) * scale),
          }}
        >
          <line
            x1={(item.from.x - minX) * scale}
            y1={(item.from.y - minY) * scale}
            x2={(item.to.x - minX) * scale}
            y2={(item.to.y - minY) * scale}
            stroke="transparent"
            strokeWidth={14}
          />
          <line
            x1={(item.from.x - minX) * scale}
            y1={(item.from.y - minY) * scale}
            x2={(item.to.x - minX) * scale}
            y2={(item.to.y - minY) * scale}
            stroke={item.color}
            strokeOpacity={item.opacity}
            strokeWidth={item.strokeWidth * scale}
            strokeLinecap="round"
          />
          {isSel && (
            <circle
              cx={(item.to.x - minX) * scale}
              cy={(item.to.y - minY) * scale}
              r={6}
              fill="var(--accent)"
              stroke="#101217"
              className="cursor-nwse-resize"
              onPointerDown={(e) => startDrag(e, item, "resize")}
            />
          )}
        </svg>
      );
    }
    const box = item.box;
    const style: React.CSSProperties = {
      left: box.x * scale,
      top: box.y * scale,
      width: box.width * scale,
      height: box.height * scale,
      opacity: item.opacity,
    };
    let content = null;
    if (item.type === "text")
      content = (
        <span
          className="block whitespace-pre"
          style={{
            fontSize: item.size * scale,
            lineHeight: LINE_HEIGHT,
            fontFamily: CSS_FONTS[item.font].family,
            fontWeight: CSS_FONTS[item.font].weight,
            color: item.color,
          }}
        >
          {item.text}
        </span>
      );
    else if (item.type === "image")
      content = (
        <img
          src={item.url}
          alt=""
          draggable={false}
          className="size-full select-none"
        />
      );
    else if (item.type === "highlight")
      Object.assign(style, {
        background: item.color,
        mixBlendMode: "multiply",
      });
    else
      Object.assign(style, {
        border: `${Math.max(1, item.strokeWidth * scale)}px solid ${item.stroke}`,
        background: item.fill ?? "transparent",
        borderRadius: item.type === "ellipse" ? "50%" : 0,
      });
    return (
      <div
        {...common}
        className={cn(
          "absolute outline-none",
          tool === "select" && "cursor-move",
          isSel && "ring-2 ring-[var(--ring)] ring-offset-1",
        )}
        style={style}
      >
        {content}
        {isSel && (
          <span
            aria-hidden="true"
            className="absolute -bottom-1.5 -right-1.5 size-3 cursor-nwse-resize rounded-sm border border-[#101217] bg-[var(--accent)]"
            onPointerDown={(e) => startDrag(e, item, "resize")}
          />
        )}
      </div>
    );
  };

  const toolbar = (
    <div
      className="sticky -top-4 z-10 -mx-4 -mt-4 mb-3 flex flex-wrap items-center gap-1 border-b border-line bg-bg/95 px-4 py-2 backdrop-blur lg:-top-5 lg:-mx-5 lg:-mt-5 lg:px-5"
      role="toolbar"
      aria-label="Editing tools"
    >
      {TOOLS.map((t) => (
        <Tip key={t.id} label={t.label} shortcut={t.key}>
          <Button
            size="icon-sm"
            variant={tool === t.id ? "subtle" : "ghost"}
            aria-label={t.label}
            aria-pressed={tool === t.id}
            onClick={() => setTool(t.id)}
            className={cn(tool === t.id && "ring-1 ring-[var(--ring)]")}
          >
            <t.icon aria-hidden="true" />
          </Button>
        </Tip>
      ))}
      <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
      <Button size="sm" variant="ghost" onClick={() => setSigning(true)}>
        <PenLine aria-hidden="true" />
        Signature
      </Button>
      <FileButton
        accept={IMAGE_ACCEPT}
        multiple={false}
        size="sm"
        variant="ghost"
        onFiles={async ([file]) => {
          try {
            const image = await normalizeImage(
              new Uint8Array(await file.arrayBuffer()),
            );
            placeImage(image, `Image: ${file.name}`, 240);
          } catch {
            /* reported by the empty result */
          }
        }}
      >
        <ImagePlus aria-hidden="true" />
        Image
      </FileButton>
      <div className="ml-auto flex items-center gap-1 text-[12.5px]">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Previous page"
          disabled={page === 0}
          onClick={() => {
            setPage(page - 1);
            setSelectedId(null);
          }}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <span className="tabular" aria-live="polite">
          Page {page + 1} of {doc.pageCount}
        </span>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Next page"
          disabled={page >= doc.pageCount - 1}
          onClick={() => {
            setPage(page + 1);
            setSelectedId(null);
          }}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
    </div>
  );

  const main = (
    <div ref={holder} onKeyDown={onKeyDown}>
      {toolbar}
      {size ? (
        <div
          className="relative mx-auto bg-white shadow-[0_1px_3px_rgba(0,0,0,0.2)]"
          style={{ width, height: size.height * scale }}
        >
          <PageThumb
            doc={doc}
            index={page}
            width={width}
            className="!h-full [&_img]:!max-h-none [&_img]:size-full [&_img]:border-0 [&_img]:shadow-none"
          />
          <div
            ref={overlay}
            data-testid="edit-overlay"
            className={cn(
              "absolute inset-0 touch-none",
              tool !== "select" && "cursor-crosshair",
            )}
            onPointerDown={onOverlayDown}
            onPointerMove={onOverlayMove}
            onPointerUp={onOverlayUp}
            aria-label={`Page ${page + 1} editing area`}
          >
            {pageItems.map(renderItem)}
            {draftRect && tool !== "line" && (
              <div
                className="pointer-events-none absolute border border-dashed border-[var(--ring)] bg-accent-soft"
                style={{
                  left: draftRect.x * scale,
                  top: draftRect.y * scale,
                  width: draftRect.width * scale,
                  height: draftRect.height * scale,
                }}
              />
            )}
          </div>
        </div>
      ) : (
        <div
          className="mx-auto animate-pulse rounded bg-elevated"
          style={{ width, height: width * 1.3 }}
        />
      )}
    </div>
  );

  const properties = selected && (
    <div className="space-y-3 rounded-lg border border-line bg-surface p-3">
      <div className="flex items-center justify-between">
        <h3 className="text-[12.5px] font-semibold capitalize">
          {selected.type === "image"
            ? selected.label.split(":")[0]
            : selected.type}
        </h3>
        <Button size="xs" variant="danger" onClick={removeSelected}>
          <Trash2 aria-hidden="true" />
          Delete
        </Button>
      </div>
      {selected.type === "text" && (
        <>
          <Field label="Text" htmlFor={ids.text}>
            <textarea
              ref={textArea}
              id={ids.text}
              rows={3}
              className="w-full rounded-md border border-control bg-surface px-2.5 py-1.5 text-[13px] text-fg focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
              value={selected.text}
              maxLength={2000}
              onChange={(e) =>
                update(selected.id, {
                  text: e.target.value,
                  box: textBox(
                    { ...selected, text: e.target.value },
                    selected.box.x,
                    selected.box.y,
                  ),
                } as Partial<Item>)
              }
            />
          </Field>
          {!isWinAnsi(selected.text) && (
            <Note>
              Characters outside Latin scripts are placed as an image, so they
              will not be selectable text.
            </Note>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Field label="Font" htmlFor={ids.font}>
              <Select
                id={ids.font}
                value={selected.font}
                onChange={(e) => {
                  const font = e.target.value as FontId;
                  setStyle({ ...style, font });
                  update(selected.id, {
                    font,
                    box: textBox(
                      { ...selected, font },
                      selected.box.x,
                      selected.box.y,
                    ),
                  } as Partial<Item>);
                }}
              >
                <option value="helvetica">Sans</option>
                <option value="helvetica-bold">Sans bold</option>
                <option value="times">Serif</option>
                <option value="courier">Mono</option>
              </Select>
            </Field>
            <Field label="Size" htmlFor={ids.size}>
              <Input
                id={ids.size}
                type="number"
                min={4}
                max={200}
                value={selected.size}
                onChange={(e) => {
                  const s = Math.max(
                    4,
                    Math.min(200, Number(e.target.value) || 4),
                  );
                  setStyle({ ...style, size: s });
                  update(selected.id, {
                    size: s,
                    box: textBox(
                      { ...selected, size: s },
                      selected.box.x,
                      selected.box.y,
                    ),
                  } as Partial<Item>);
                }}
              />
            </Field>
          </div>
        </>
      )}
      {(selected.type === "text" ||
        selected.type === "highlight" ||
        selected.type === "line") && (
        <Field label="Color" htmlFor={ids.color}>
          <Input
            id={ids.color}
            type="color"
            value={selected.color}
            onChange={(e) => {
              update(selected.id, { color: e.target.value } as Partial<Item>);
              setStyle({
                ...style,
                ...(selected.type === "text"
                  ? { color: e.target.value }
                  : selected.type === "highlight"
                    ? { highlight: e.target.value }
                    : { stroke: e.target.value }),
              });
            }}
          />
        </Field>
      )}
      {(selected.type === "rect" || selected.type === "ellipse") && (
        <div className="grid grid-cols-2 gap-2">
          <Field label="Outline" htmlFor={ids.stroke}>
            <Input
              id={ids.stroke}
              type="color"
              value={selected.stroke}
              onChange={(e) => {
                update(selected.id, {
                  stroke: e.target.value,
                } as Partial<Item>);
                setStyle({ ...style, stroke: e.target.value });
              }}
            />
          </Field>
          <Field label="Fill" htmlFor={ids.fill}>
            <Select
              id={ids.fill}
              value={selected.fill ?? ""}
              onChange={(e) =>
                update(selected.id, {
                  fill: e.target.value || null,
                } as Partial<Item>)
              }
            >
              <option value="">None</option>
              <option value="#ffffff">White</option>
              <option value="#000000">Black</option>
              <option value="#fef08a">Yellow</option>
              <option value="#bfdbfe">Blue</option>
            </Select>
          </Field>
        </div>
      )}
      {(selected.type === "rect" ||
        selected.type === "ellipse" ||
        selected.type === "line") && (
        <Field
          label={`Line width: ${selected.strokeWidth} pt`}
          htmlFor={ids.width}
        >
          <input
            id={ids.width}
            type="range"
            min={0.5}
            max={12}
            step={0.5}
            value={selected.strokeWidth}
            onChange={(e) => {
              update(selected.id, {
                strokeWidth: Number(e.target.value),
              } as Partial<Item>);
              setStyle({ ...style, strokeWidth: Number(e.target.value) });
            }}
            className="w-full"
          />
        </Field>
      )}
      <Field
        label={`Opacity: ${Math.round(selected.opacity * 100)}%`}
        htmlFor={ids.opacity}
      >
        <input
          id={ids.opacity}
          type="range"
          min={0.1}
          max={1}
          step={0.05}
          value={selected.opacity}
          onChange={(e) =>
            update(selected.id, {
              opacity: Number(e.target.value),
            } as Partial<Item>)
          }
          className="w-full"
        />
      </Field>
      <p className="text-[11.5px] text-muted">
        Drag to move · corner handle resizes · arrow keys nudge · Delete removes
      </p>
    </div>
  );

  const panel = (
    <Panel
      title="Edit & sign"
      description="Pick a tool, then click or drag on the page."
      footer={
        <>
          {footer({ continueDocId: doc.id })}
          {!job.running && (
            <Button
              variant="primary"
              disabled={items.length === 0}
              onClick={() => void apply()}
            >
              Apply {items.length ? plural(items.length, "change") : "changes"}
            </Button>
          )}
        </>
      }
    >
      <DocPicker />
      {properties ?? (
        <Note>
          {items.length
            ? `${plural(items.length, "change")} on ${plural(new Set(items.map((i) => i.page)).size, "page")}. Select an item to change it.`
            : "Nothing added yet. Text, signatures and images are placed on top of the page; existing text is not changed."}
        </Note>
      )}
      <Note>
        To cover text permanently, flatten or rasterize afterwards: a white box
        hides text visually but does not delete it from the file.
      </Note>
    </Panel>
  );

  return (
    <>
      <ToolLayout main={main} panel={panel} />
      <SignatureDialog
        open={signing}
        onOpenChange={setSigning}
        onDone={(image) => placeImage(image, "Signature", 180)}
      />
    </>
  );
}

// Re-exported for tests of the editor's text measurement.
export const _internal = { textBox };
