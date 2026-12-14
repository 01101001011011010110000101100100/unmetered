import {
  Button,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Logo,
  Progress,
  ResizeHandle,
  Spinner,
  Tip,
  SupportButton,
  cn,
  useToast,
} from "@unmetered/ui";
import { MoreHorizontal, Pencil, Search, Settings, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import {
  clearCaptures,
  deleteCapture,
  renameCapture,
  type CaptureMeta,
} from "../../storage/captures";
import { formatBytes } from "../../storage/db";
import {
  dimensions,
  errorMessage,
  formatDate,
  hostOf,
  plural,
} from "../lib/format";
import { PANES, usePaneWidth, useViewportWidth } from "../lib/layout";

export function RenameField({
  initial,
  onDone,
  label,
}: {
  initial: string;
  onDone: (name: string | null) => void;
  label: string;
}) {
  const [value, setValue] = useState(initial);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onDone(value.trim() || null);
      }}
    >
      <Input
        autoFocus
        aria-label={label}
        value={value}
        maxLength={120}
        className="h-7 text-[13px]"
        onChange={(event) => setValue(event.target.value)}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={() => onDone(value.trim() || null)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onDone(null);
          }
        }}
      />
    </form>
  );
}

export function Sidebar({
  captures,
  error,
  usage,
  activeId,
  onOpen,
  view,
  onSettings,
}: {
  captures: CaptureMeta[] | null;
  error: string | null;
  usage: { usage: number; quota: number } | null;
  activeId: string | null;
  onOpen: (id: string | null) => void;
  view: "table" | "settings";
  onSettings: () => void;
}) {
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<CaptureMeta | null>(null);
  const [clearing, setClearing] = useState(false);

  const shown = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!captures || !needle) return captures ?? [];
    return captures.filter(
      (capture) =>
        capture.name.toLocaleLowerCase().includes(needle) ||
        capture.source.url.toLocaleLowerCase().includes(needle),
    );
  }, [captures, query]);

  const rename = async (capture: CaptureMeta, name: string | null) => {
    setRenaming(null);
    if (!name || name === capture.name) return;
    try {
      await renameCapture(capture.id, name);
    } catch (cause) {
      toast({
        tone: "error",
        title: "Rename failed",
        description: errorMessage(cause, ""),
      });
    }
  };

  const remove = async (capture: CaptureMeta) => {
    try {
      await deleteCapture(capture.id);
      if (capture.id === activeId) onOpen(null);
      toast({ title: `Deleted “${capture.name}”` });
    } catch (cause) {
      toast({
        tone: "error",
        title: "Delete failed",
        description: errorMessage(cause, ""),
      });
    }
  };

  const clearAll = async () => {
    try {
      await clearCaptures();
      onOpen(null);
      toast({ title: "All saved tables were deleted" });
    } catch (cause) {
      toast({
        tone: "error",
        title: "Could not clear saved tables",
        description: errorMessage(cause, ""),
      });
    }
  };

  const [savedWidth, setSavedWidth] = usePaneWidth("sidebar");
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  // Keep at least ~55% of the window for the table.
  const maxWidth = Math.max(
    PANES.sidebar.min,
    Math.round(useViewportWidth() * 0.45),
  );
  const width = Math.min(dragWidth ?? savedWidth, maxWidth);

  return (
    <aside
      className={cn(
        "relative flex h-full shrink-0 flex-col border-r border-line bg-panel",
        dragWidth !== null && "select-none",
      )}
      style={{ width }}
      aria-label="Saved tables"
    >
      <ResizeHandle
        edge="right"
        label="Resize sidebar"
        width={width}
        bounds={PANES.sidebar}
        maxWidth={maxWidth}
        onPreview={setDragWidth}
        onCommit={(next) => {
          setDragWidth(null);
          setSavedWidth(next);
        }}
      />
      <div className="flex h-12 items-center gap-2 border-b border-line px-3">
        <Logo size={22} />
        <span className="flex-1 truncate text-[13.5px] font-semibold">
          Unmetered Tables
        </span>
        <SupportButton />
        <Tip label="Settings">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Settings"
            aria-pressed={view === "settings"}
            className={cn(view === "settings" && "bg-active text-fg")}
            onClick={onSettings}
          >
            <Settings />
          </Button>
        </Tip>
      </div>
      <div className="p-2">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-subtle"
            aria-hidden="true"
          />
          <Input
            type="search"
            placeholder="Search saved tables"
            aria-label="Search saved tables"
            className="h-8 pl-8 text-[12.5px]"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {captures === null ? (
          <div className="flex justify-center py-6">
            <Spinner label="Loading saved tables" />
          </div>
        ) : error ? (
          <p role="alert" className="px-2 py-3 text-[12.5px] text-danger">
            {error}
          </p>
        ) : !captures.length ? (
          <p className="px-2 py-3 text-[12.5px] leading-relaxed text-muted">
            Nothing saved yet. Open the extension on a page with a table and
            choose <b className="text-fg">Save</b>.
          </p>
        ) : !shown.length ? (
          <p className="px-2 py-3 text-[12.5px] text-muted">
            No saved tables match “{query}”.
          </p>
        ) : (
          <ul className="space-y-0.5">
            {shown.map((capture) => {
              const active = capture.id === activeId && view === "table";
              return (
                <li key={capture.id} className="group relative">
                  {renaming === capture.id ? (
                    <div className="px-1 py-1">
                      <RenameField
                        initial={capture.name}
                        label="Table name"
                        onDone={(name) => void rename(capture, name)}
                      />
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        aria-current={active ? "page" : undefined}
                        onClick={() => onOpen(capture.id)}
                        className={cn(
                          "w-full rounded-md px-2.5 py-2 pr-9 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
                          active ? "bg-active" : "hover:bg-hover",
                        )}
                      >
                        <span className="flex items-center gap-1.5">
                          {active && (
                            <span
                              className="size-1.5 shrink-0 rounded-full bg-accent"
                              aria-hidden="true"
                            />
                          )}
                          <span className="truncate text-[13px] font-medium text-fg">
                            {capture.name}
                          </span>
                        </span>
                        <span className="mt-0.5 block truncate text-[11.5px] text-muted">
                          {dimensions(capture.rowCount, capture.columnCount)}
                          {capture.edited ? " · edited" : ""}
                        </span>
                        <span className="block truncate text-[11.5px] text-subtle">
                          {hostOf(capture.source.url)} ·{" "}
                          {formatDate(capture.updatedAt)}
                        </span>
                      </button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`Actions for ${capture.name}`}
                            className="absolute right-1.5 top-2 opacity-0 focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100"
                          >
                            <MoreHorizontal />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            onSelect={() => setRenaming(capture.id)}
                          >
                            <Pencil /> Rename
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            destructive
                            onSelect={() => setDeleting(capture)}
                          >
                            <Trash2 /> Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="space-y-2 border-t border-line px-3 py-3">
        <div className="flex items-center justify-between text-[11.5px] text-muted">
          <span>{captures ? plural(captures.length, "table") : "—"} saved</span>
          {usage && usage.quota > 0 && (
            <span title="Storage used by this extension on this device">
              {formatBytes(usage.usage)} of {formatBytes(usage.quota)}
            </span>
          )}
        </div>
        {usage && usage.quota > 0 && (
          <Progress
            value={usage.usage / usage.quota}
            label="Local storage used"
            className="h-1"
          />
        )}
        <Button
          size="xs"
          variant="ghost"
          className="w-full justify-start text-muted hover:text-danger"
          disabled={!captures?.length}
          onClick={() => setClearing(true)}
        >
          <Trash2 aria-hidden="true" /> Delete all saved tables
        </Button>
      </div>
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete this table?"
        description={
          deleting
            ? `“${deleting.name}” and its edits will be removed from this device. This cannot be undone.`
            : ""
        }
        confirmLabel="Delete"
        onConfirm={() => deleting && void remove(deleting)}
      />
      <ConfirmDialog
        open={clearing}
        onOpenChange={setClearing}
        title="Delete all saved tables?"
        description={`${captures ? plural(captures.length, "saved table") : "All tables"} and their edits will be removed from this device. This cannot be undone.`}
        confirmLabel="Delete all"
        onConfirm={() => void clearAll()}
      />
    </aside>
  );
}
