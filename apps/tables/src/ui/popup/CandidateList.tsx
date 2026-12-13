import { Badge, Button, cn, ResizeHandle, Tip } from "@unmetered/ui";
import { Crosshair, Layers, RefreshCw } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import type { CandidateMeta } from "../../core/types";
import type { CollectionStatus, ControlAction } from "../../messaging/protocol";
import { plural } from "../lib/format";
import { PANES, usePaneWidth } from "../lib/layout";

function KindBadge({ table }: { table: CandidateMeta }) {
  if (table.virtualized)
    return (
      <Badge
        tone="warning"
        title={`${table.virtualized.rendered} of ${table.virtualized.total} rows are rendered`}
      >
        Partial
      </Badge>
    );
  if (table.kind === "layout")
    return <Badge title={table.reason}>Layout</Badge>;
  if (table.kind === "header-only")
    return <Badge title={table.reason}>No rows</Badge>;
  if (table.source === "aria")
    return <Badge title="ARIA grid or table">Grid</Badge>;
  return null;
}

export function CandidateList({
  tables,
  selectedId,
  onSelect,
  onRefresh,
  onSelectOnPage,
  collection,
  onCollection,
  busy,
}: {
  tables: CandidateMeta[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onRefresh: () => void;
  onSelectOnPage: () => void;
  collection: CollectionStatus;
  onCollection: (action: ControlAction | "open") => void;
  busy: boolean;
}) {
  const list = useRef<HTMLDivElement>(null);
  const dataCount = tables.filter((table) => table.kind === "data").length;
  const ids = [
    ...(collection.state !== "idle" && collection.rows > 0
      ? ["collection"]
      : []),
    ...tables.map((table) => table.id),
  ];
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = ids.indexOf(selectedId ?? "");
    let next = -1;
    if (event.key === "ArrowDown") next = Math.min(ids.length - 1, index + 1);
    else if (event.key === "ArrowUp") next = Math.max(0, index - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = ids.length - 1;
    if (next < 0 || !ids[next]) return;
    event.preventDefault();
    onSelect(ids[next]);
    list.current
      ?.querySelector<HTMLElement>(`[data-id="${ids[next]}"]`)
      ?.focus();
  };
  const collecting =
    collection.state === "running" || collection.state === "paused";
  const [savedWidth, setSavedWidth] = usePaneWidth("candidates");
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const width = dragWidth ?? savedWidth;
  return (
    <aside
      className={cn(
        "relative flex min-h-0 shrink-0 flex-col border-r border-line bg-panel",
        dragWidth !== null && "select-none",
      )}
      style={{ width }}
      aria-label="Tables on this page"
    >
      <ResizeHandle
        edge="right"
        label="Resize table list"
        width={width}
        bounds={PANES.candidates}
        onPreview={setDragWidth}
        onCommit={(next) => {
          setDragWidth(null);
          setSavedWidth(next);
        }}
      />
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line pl-3 pr-1.5">
        <h2 className="text-[12px] font-semibold">On this page</h2>
        <span className="text-[12px] tabular text-subtle">
          {tables.length ? `${tables.length}` : ""}
        </span>
        <div className="ml-auto flex">
          <Tip label="Pick a table on the page">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Select on page"
              onClick={onSelectOnPage}
            >
              <Crosshair />
            </Button>
          </Tip>
          <Tip label="Scan again">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Refresh tables"
              onClick={onRefresh}
              disabled={busy}
            >
              <RefreshCw
                className={cn(
                  busy && "animate-spin motion-reduce:animate-none",
                )}
              />
            </Button>
          </Tip>
        </div>
      </div>
      {collection.state !== "idle" &&
        collection.state !== "picking" &&
        collection.state !== "ready" && (
          <div className="shrink-0 space-y-2 border-b border-line bg-accent-soft/40 p-2.5">
            <div className="flex items-center gap-2 text-[12px]">
              <Layers className="size-3.5 text-accent-fg" aria-hidden="true" />
              <span className="font-medium">
                {collecting
                  ? collection.state === "paused"
                    ? "Collection paused"
                    : "Collecting pages…"
                  : "Pages collected"}
              </span>
            </div>
            <p className="text-[12px] tabular text-muted" role="status">
              {plural(collection.pages, "page")} ·{" "}
              {plural(collection.rows, "row")}
            </p>
            {collection.message && (
              <p className="text-[11.5px] text-muted">{collection.message}</p>
            )}
            <div className="flex flex-wrap gap-1">
              {collecting && (
                <>
                  <Button
                    size="xs"
                    onClick={() =>
                      onCollection(
                        collection.state === "paused" ? "resume" : "pause",
                      )
                    }
                  >
                    {collection.state === "paused" ? "Resume" : "Pause"}
                  </Button>
                  <Button
                    size="xs"
                    variant="primary"
                    onClick={() => onCollection("finish")}
                  >
                    Finish
                  </Button>
                </>
              )}
              <Button
                size="xs"
                variant="ghost"
                onClick={() => onCollection(collecting ? "cancel" : "discard")}
              >
                {collecting ? "Cancel" : "Discard"}
              </Button>
            </div>
          </div>
        )}
      <div
        ref={list}
        role="listbox"
        aria-label="Detected tables"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="min-h-0 flex-1 overflow-y-auto p-1.5"
      >
        {collection.state === "done" && collection.rows > 0 && (
          <Candidate
            id="collection"
            number={<Layers className="size-3" aria-hidden="true" />}
            name={`${collection.tableName} · collected`}
            meta={`${plural(collection.rows, "row")} · ${plural(collection.pages, "page")}`}
            selected={selectedId === "collection"}
            onSelect={onSelect}
            tabbable={selectedId === "collection" || !selectedId}
          />
        )}
        {tables.map((table, index) => (
          <div key={table.id}>
            {index === dataCount && dataCount > 0 && (
              <p className="px-2 pb-1 pt-3 text-[10.5px] font-semibold uppercase tracking-wide text-subtle">
                Likely layout or empty
              </p>
            )}
            <Candidate
              id={table.id}
              number={table.number}
              name={table.name}
              meta={`${table.rows.toLocaleString()} × ${table.columns.toLocaleString()}`}
              headers={table.headers.filter(Boolean).join(" · ")}
              badge={<KindBadge table={table} />}
              selected={selectedId === table.id}
              muted={table.kind !== "data"}
              onSelect={onSelect}
              tabbable={selectedId ? selectedId === table.id : index === 0}
            />
          </div>
        ))}
      </div>
    </aside>
  );
}

function Candidate({
  id,
  number,
  name,
  meta,
  headers,
  badge,
  selected,
  muted,
  onSelect,
  tabbable,
}: {
  id: string;
  number: React.ReactNode;
  name: string;
  meta: string;
  headers?: string;
  badge?: React.ReactNode;
  selected: boolean;
  muted?: boolean;
  onSelect: (id: string) => void;
  tabbable: boolean;
}) {
  return (
    <div
      role="option"
      aria-selected={selected}
      data-id={id}
      tabIndex={tabbable ? 0 : -1}
      title={name}
      onClick={() => onSelect(id)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(id);
        }
      }}
      className={cn(
        "group relative mb-px flex cursor-default gap-2.5 rounded-md px-2 py-2 outline-none transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ring)]",
        selected && "bg-active hover:bg-active",
      )}
    >
      {selected && (
        <span
          className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-[var(--accent)]"
          aria-hidden="true"
        />
      )}
      <span
        className={cn(
          "mt-px grid h-[18px] min-w-[18px] shrink-0 place-items-center rounded px-1 text-[10.5px] font-semibold tabular",
          selected
            ? "bg-[var(--accent)] text-[var(--on-accent)]"
            : "bg-elevated text-muted",
        )}
        aria-hidden="true"
      >
        {number}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block truncate text-[12.5px] font-medium",
            muted && !selected && "text-muted",
          )}
          dir="auto"
        >
          {name}
        </span>
        <span className="mt-0.5 flex items-center gap-1.5 text-[11.5px] tabular text-subtle">
          <span className="shrink-0">{meta}</span>
          {badge}
        </span>
        {headers && (
          <span
            className="mt-0.5 block truncate text-[11px] text-subtle"
            dir="auto"
          >
            {headers}
          </span>
        )}
      </span>
    </div>
  );
}
