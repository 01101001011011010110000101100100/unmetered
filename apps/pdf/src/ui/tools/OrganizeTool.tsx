import { Badge, Button, cn, Input, Kbd, Separator, Tip } from "@unmetered/ui";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  FilePlus2,
  Redo2,
  RotateCcw,
  RotateCw,
  SquareCheck,
  ArrowDownUp,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { plural } from "../../core/format";
import { baseName, sanitizeFileName } from "../../core/naming";
import {
  commit,
  deleteSlots,
  dropTarget,
  duplicateSlots,
  historyOf,
  moveSlots,
  nudgeSlots,
  redo,
  reverseSlots,
  rotateSlots,
  slotsFor,
  undo,
  type History,
  type PageSlot,
} from "../../core/pages";
import { runJob } from "../../worker/client";
import {
  DocStatus,
  DropZone,
  Field,
  FileButton,
  Note,
  PageThumb,
  Panel,
  PDF_ACCEPT,
  ToolLayout,
} from "../components";
import { useDocs, type OpenDoc } from "../docs";
import { MIME } from "../lib/download";
import { useOpen, useOutput } from "./common";

const TILE = 128;
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function OrganizeTool({ mode }: { mode: "merge" | "organize" }) {
  const { docs, selected, remove } = useDocs();
  const open = useOpen();
  const { job, setOutput, footer } = useOutput();
  const [included, setIncluded] = useState<string[]>(() =>
    mode === "merge" ? docs.map((d) => d.id) : selected ? [selected.id] : [],
  );
  const [history, setHistory] = useState<History<PageSlot[]>>(() =>
    historyOf([]),
  );
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<{
    index: number;
    after: boolean;
  } | null>(null);
  const [name, setName] = useState("");
  const grid = useRef<HTMLDivElement>(null);
  const anchor = useRef<string | null>(null);
  const slots = history.present;
  const nameId = useId();

  // New files opened while this tool is showing join the workspace.
  const known = useRef(new Set(docs.map((d) => d.id)));
  useEffect(() => {
    const fresh = docs.filter((d) => !known.current.has(d.id)).map((d) => d.id);
    docs.forEach((d) => known.current.add(d.id));
    if (fresh.length) setIncluded((current) => [...current, ...fresh]);
  }, [docs]);

  const includedDocs = useMemo(
    () =>
      included
        .map((id) => docs.find((d) => d.id === id))
        .filter((d): d is OpenDoc => !!d),
    [included, docs],
  );
  const ready = includedDocs.filter(
    (d) => d.status === "ready" && !d.encrypted,
  );
  const blocked = includedDocs.filter(
    (d) => d.status !== "ready" || d.encrypted,
  );

  // Add slots for documents that became ready; drop slots of closed ones.
  const seeded = useRef(new Set<string>());
  useEffect(() => {
    const add = ready.filter((d) => !seeded.current.has(d.id));
    const live = new Set(ready.map((d) => d.id));
    const stale = slots.some((s) => !live.has(s.docId));
    if (!add.length && !stale) return;
    add.forEach((d) => seeded.current.add(d.id));
    for (const id of [...seeded.current])
      if (!live.has(id)) seeded.current.delete(id);
    setHistory((h) => ({
      ...historyOf([
        ...h.present.filter((s) => live.has(s.docId)),
        ...add.flatMap((d) => slotsFor(d.id, d.pageCount)),
      ]),
    }));
  }, [ready, slots]);

  const letterOf = useCallback(
    (docId: string) => LETTERS[included.indexOf(docId) % 26] ?? "?",
    [included],
  );
  const docOf = useCallback(
    (id: string) => docs.find((d) => d.id === id),
    [docs],
  );

  const apply = (next: PageSlot[]) => {
    setHistory((h) => commit(h, next));
    setOutput(null);
  };
  const targetKeys = () =>
    selection.size ? selection : new Set(focusKey ? [focusKey] : []);

  const act = {
    rotate: (delta: 90 | -90) => apply(rotateSlots(slots, targetKeys(), delta)),
    remove: () => {
      const keys = targetKeys();
      if (!keys.size) return;
      const index = slots.findIndex((s) => keys.has(s.key));
      const next = deleteSlots(slots, keys);
      apply(next);
      setSelection(new Set());
      setFocusKey(next[Math.min(index, next.length - 1)]?.key ?? null);
    },
    duplicate: () => apply(duplicateSlots(slots, targetKeys())),
    nudge: (dir: -1 | 1) => apply(nudgeSlots(slots, targetKeys(), dir)),
    reverse: () => apply(reverseSlots(slots)),
    undo: () => setHistory(undo),
    redo: () => setHistory(redo),
  };

  const selectTile = (
    key: string,
    event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean },
  ) => {
    setFocusKey(key);
    if (event.shiftKey && anchor.current) {
      const a = slots.findIndex((s) => s.key === anchor.current);
      const b = slots.findIndex((s) => s.key === key);
      const [from, to] = a < b ? [a, b] : [b, a];
      setSelection(new Set(slots.slice(from, to + 1).map((s) => s.key)));
      return;
    }
    anchor.current = key;
    if (event.ctrlKey || event.metaKey)
      setSelection((current) => {
        const next = new Set(current);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    else setSelection(new Set([key]));
  };

  const columns = () => {
    const el = grid.current;
    if (!el) return 1;
    return Math.max(1, Math.floor((el.clientWidth + 12) / (TILE + 28)));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = slots.findIndex((s) => s.key === focusKey);
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key;
    const focusAt = (i: number) => {
      const slot = slots[Math.max(0, Math.min(slots.length - 1, i))];
      if (!slot) return;
      setFocusKey(slot.key);
      if (event.shiftKey)
        selectTile(slot.key, {
          shiftKey: true,
          ctrlKey: false,
          metaKey: false,
        });
    };
    if (mod && key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) act.redo();
      else act.undo();
    } else if (mod && key.toLowerCase() === "y") {
      event.preventDefault();
      act.redo();
    } else if (mod && key.toLowerCase() === "a") {
      event.preventDefault();
      setSelection(new Set(slots.map((s) => s.key)));
    } else if (mod && key.toLowerCase() === "d") {
      event.preventDefault();
      act.duplicate();
    } else if (event.altKey && (key === "ArrowLeft" || key === "ArrowRight")) {
      event.preventDefault();
      act.nudge(key === "ArrowLeft" ? -1 : 1);
    } else if (key === "ArrowLeft" || key === "ArrowRight") {
      event.preventDefault();
      focusAt(index + (key === "ArrowLeft" ? -1 : 1));
    } else if (key === "ArrowUp" || key === "ArrowDown") {
      event.preventDefault();
      focusAt(index + (key === "ArrowUp" ? -columns() : columns()));
    } else if (key === "Home" || key === "End") {
      event.preventDefault();
      focusAt(key === "Home" ? 0 : slots.length - 1);
    } else if (key === " ") {
      event.preventDefault();
      if (focusKey)
        selectTile(focusKey, {
          shiftKey: false,
          ctrlKey: true,
          metaKey: false,
        });
    } else if (key === "Delete" || key === "Backspace") {
      event.preventDefault();
      act.remove();
    } else if (key.toLowerCase() === "r" && !mod) {
      event.preventDefault();
      act.rotate(event.shiftKey ? -90 : 90);
    } else if (key === "Escape") {
      setSelection(new Set());
    }
  };

  // Keep DOM focus on the focused tile.
  useEffect(() => {
    if (!focusKey || !grid.current?.contains(document.activeElement)) return;
    grid.current
      .querySelector<HTMLElement>(`[data-key="${focusKey}"]`)
      ?.focus({ preventScroll: false });
  }, [focusKey, slots]);

  const save = async (onlySelected: boolean) => {
    const picks = (
      onlySelected ? slots.filter((s) => selection.has(s.key)) : slots
    ).map((s) => ({ docId: s.docId, index: s.index, rotate: s.rotate }));
    const sources = ready
      .filter((d) => picks.some((p) => p.docId === d.id))
      .map((d) => ({ id: d.id, bytes: d.bytes }));
    const first = ready[0]?.name ?? "document.pdf";
    const fallback =
      mode === "merge" && ready.length > 1
        ? "merged"
        : `${baseName(first)}-${onlySelected ? "extract" : "organized"}`;
    const fileName = `${sanitizeFileName(name.replace(/\.pdf$/i, "")) || fallback}.pdf`;
    const bytes = await job.run(
      onlySelected ? "Extracting pages" : "Building PDF",
      ({ signal, progress }) =>
        runJob(
          "assemble",
          { sources, picks },
          { signal, onProgress: progress },
        ),
    );
    if (bytes)
      setOutput({
        name: fileName,
        bytes,
        type: MIME.pdf,
        detail: plural(picks.length, "page"),
      });
  };

  if (includedDocs.length === 0)
    return (
      <div className="mx-auto w-full max-w-[720px] p-4 sm:p-6">
        <DropZone
          title={
            mode === "merge"
              ? "Drop the PDFs to merge"
              : "Drop a PDF to organize"
          }
          hint={
            mode === "merge"
              ? "Add two or more files. You can reorder files and pages next."
              : "Pages appear as thumbnails you can drag, rotate and delete."
          }
          accept={PDF_ACCEPT}
          onFiles={open}
        />
      </div>
    );

  const count = selection.size;
  const toolbar = (
    <div className="sticky -top-4 z-10 -mx-4 -mt-4 mb-3 flex flex-wrap items-center gap-1 border-b border-line bg-bg/95 px-4 py-2 backdrop-blur lg:-top-5 lg:-mx-5 lg:-mt-5 lg:px-5">
      <Tip label="Select all" shortcut="Ctrl+A">
        <Button
          size="sm"
          variant="ghost"
          onClick={() =>
            setSelection(
              count === slots.length
                ? new Set()
                : new Set(slots.map((s) => s.key)),
            )
          }
        >
          <SquareCheck aria-hidden="true" />
          {count === slots.length && count > 0
            ? "Clear selection"
            : "Select all"}
        </Button>
      </Tip>
      <Separator orientation="vertical" />
      <Tip label="Rotate left" shortcut="Shift+R">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Rotate left"
          disabled={!count && !focusKey}
          onClick={() => act.rotate(-90)}
        >
          <RotateCcw aria-hidden="true" />
        </Button>
      </Tip>
      <Tip label="Rotate right" shortcut="R">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Rotate right"
          disabled={!count && !focusKey}
          onClick={() => act.rotate(90)}
        >
          <RotateCw aria-hidden="true" />
        </Button>
      </Tip>
      <Tip label="Duplicate" shortcut="Ctrl+D">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Duplicate"
          disabled={!count && !focusKey}
          onClick={act.duplicate}
        >
          <Copy aria-hidden="true" />
        </Button>
      </Tip>
      <Tip label="Delete" shortcut="Del">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Delete pages"
          disabled={!count && !focusKey}
          onClick={act.remove}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </Tip>
      <Tip label="Reverse order">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Reverse order"
          disabled={slots.length < 2}
          onClick={act.reverse}
        >
          <ArrowDownUp aria-hidden="true" />
        </Button>
      </Tip>
      <Separator orientation="vertical" />
      <Tip label="Undo" shortcut="Ctrl+Z">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Undo"
          disabled={!history.past.length}
          onClick={act.undo}
        >
          <Undo2 aria-hidden="true" />
        </Button>
      </Tip>
      <Tip label="Redo" shortcut="Ctrl+Shift+Z">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Redo"
          disabled={!history.future.length}
          onClick={act.redo}
        >
          <Redo2 aria-hidden="true" />
        </Button>
      </Tip>
      <span
        className="ml-auto text-[12px] text-muted tabular"
        aria-live="polite"
      >
        {count
          ? `${count} of ${plural(slots.length, "page")} selected`
          : plural(slots.length, "page")}
      </span>
    </div>
  );

  const main = (
    <>
      {toolbar}
      {blocked.map((doc) => (
        <div
          key={doc.id}
          className="mb-3 rounded-xl border border-line bg-surface"
        >
          <DocStatus doc={doc} />
        </div>
      ))}
      {slots.length === 0 && ready.length > 0 && (
        <Note>All pages were deleted. Undo, or add files to continue.</Note>
      )}
      <div
        ref={grid}
        role="listbox"
        aria-label="Pages. Arrow keys move, Space selects, Alt+Arrow moves pages, R rotates, Delete removes."
        aria-multiselectable="true"
        className="grid gap-3"
        style={{
          gridTemplateColumns: `repeat(auto-fill, minmax(${TILE + 16}px, 1fr))`,
        }}
        onKeyDown={onKeyDown}
      >
        {slots.map((slot, i) => {
          const doc = docOf(slot.docId);
          if (!doc) return null;
          const isSelected = selection.has(slot.key);
          const indicator = dragOver?.index === i;
          return (
            <div
              key={slot.key}
              data-key={slot.key}
              role="option"
              aria-selected={isSelected}
              aria-label={`Page ${i + 1}: ${doc.name} page ${slot.index + 1}${slot.rotate ? `, rotated ${slot.rotate} degrees` : ""}`}
              tabIndex={slot.key === (focusKey ?? slots[0]?.key) ? 0 : -1}
              draggable
              onFocus={() => setFocusKey(slot.key)}
              onClick={(event) => selectTile(slot.key, event)}
              onDragStart={(event) => {
                if (!selection.has(slot.key)) setSelection(new Set([slot.key]));
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData(
                  "application/x-unmetered-page",
                  slot.key,
                );
              }}
              onDragOver={(event) => {
                if (
                  !event.dataTransfer.types.includes(
                    "application/x-unmetered-page",
                  )
                )
                  return;
                event.preventDefault();
                const rect = event.currentTarget.getBoundingClientRect();
                setDragOver({
                  index: i,
                  after: event.clientX > rect.left + rect.width / 2,
                });
              }}
              onDragLeave={() => setDragOver(null)}
              onDrop={(event) => {
                if (
                  !event.dataTransfer.types.includes(
                    "application/x-unmetered-page",
                  )
                )
                  return;
                event.preventDefault();
                const keys = selection.size
                  ? selection
                  : new Set([
                      event.dataTransfer.getData(
                        "application/x-unmetered-page",
                      ),
                    ]);
                const over = dragOver?.after ? i + 1 : i;
                apply(moveSlots(slots, keys, dropTarget(slots, keys, over)));
                setDragOver(null);
              }}
              onDragEnd={() => setDragOver(null)}
              className={cn(
                "group relative flex flex-col items-center gap-1.5 rounded-lg border p-2 outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ring)]",
                isSelected
                  ? "border-[var(--accent)] bg-accent-soft"
                  : "border-transparent hover:bg-hover",
              )}
            >
              {indicator && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute inset-y-2 w-0.5 rounded bg-[var(--accent)]",
                    dragOver.after ? "-right-2" : "-left-2",
                  )}
                />
              )}
              <PageThumb
                doc={doc}
                index={slot.index}
                width={TILE}
                rotate={slot.rotate}
              />
              <div className="flex w-full items-center justify-between gap-1 text-[11.5px]">
                <span className="tabular font-medium text-fg">{i + 1}</span>
                <span className="truncate text-muted">
                  {included.length > 1 && (
                    <Badge className="mr-1 px-1 leading-4">
                      {letterOf(slot.docId)}
                    </Badge>
                  )}
                  p{slot.index + 1}
                  {slot.rotate ? ` · ${slot.rotate}°` : ""}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );

  const moveDoc = (id: string, dir: -1 | 1) => {
    const order = [...included];
    const at = order.indexOf(id);
    const to = at + dir;
    if (to < 0 || to >= order.length) return;
    [order[at], order[to]] = [order[to], order[at]];
    setIncluded(order);
    const rank = new Map(order.map((d, i) => [d, i]));
    apply([...slots].sort((a, b) => rank.get(a.docId)! - rank.get(b.docId)!));
  };

  const panel = (
    <Panel
      title={mode === "merge" ? "Merge PDFs" : "Organize pages"}
      description="Drag pages to reorder. Select with click, Shift or Ctrl."
      footer={
        <>
          {footer()}
          {!job.running && (
            <div className="flex flex-col gap-2">
              <Button
                variant="primary"
                disabled={slots.length === 0}
                onClick={() => void save(false)}
              >
                {mode === "merge" && ready.length > 1
                  ? "Merge into one PDF"
                  : "Save PDF"}
              </Button>
              <Button disabled={count === 0} onClick={() => void save(true)}>
                Extract{" "}
                {count ? plural(count, "selected page") : "selected pages"}
              </Button>
            </div>
          )}
        </>
      }
    >
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-[12.5px] font-medium text-fg">Files</h3>
          <FileButton accept={PDF_ACCEPT} onFiles={open} size="sm">
            <FilePlus2 aria-hidden="true" />
            Add PDFs
          </FileButton>
        </div>
        <ol className="space-y-1.5">
          {includedDocs.map((doc, i) => (
            <li
              key={doc.id}
              className="flex items-center gap-2 rounded-lg border border-line bg-surface px-2 py-1.5 text-[12.5px]"
            >
              <Badge>{letterOf(doc.id)}</Badge>
              <span className="min-w-0 flex-1 truncate" title={doc.name}>
                {doc.name}
              </span>
              <span className="shrink-0 text-muted">
                {doc.status === "ready" ? doc.pageCount : "…"}
              </span>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={`Move ${doc.name} up`}
                disabled={i === 0}
                onClick={() => moveDoc(doc.id, -1)}
              >
                <ArrowUp aria-hidden="true" />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={`Move ${doc.name} down`}
                disabled={i === includedDocs.length - 1}
                onClick={() => moveDoc(doc.id, 1)}
              >
                <ArrowDown aria-hidden="true" />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={`Remove ${doc.name}`}
                onClick={() => {
                  setIncluded((current) => current.filter((d) => d !== doc.id));
                  if (mode === "organize") remove(doc.id);
                }}
              >
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ol>
      </div>
      <Field label="File name" htmlFor={nameId}>
        <Input
          id={nameId}
          value={name}
          placeholder={
            mode === "merge" && ready.length > 1
              ? "merged"
              : `${baseName(ready[0]?.name ?? "document")}-organized`
          }
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <div className="space-y-1 text-[12px] text-muted">
        <p className="font-medium text-fg">Keyboard</p>
        <p>
          <Kbd>←</Kbd> <Kbd>→</Kbd> move focus · <Kbd>Space</Kbd> select ·{" "}
          <Kbd>Alt</Kbd>+<Kbd>←</Kbd> move page · <Kbd>R</Kbd> rotate ·{" "}
          <Kbd>Del</Kbd> delete
        </p>
      </div>
      <Note>
        Form fields in merged files keep their appearance but may no longer be
        editable. Links between files are not kept.
      </Note>
    </Panel>
  );

  return <ToolLayout main={main} panel={panel} />;
}
