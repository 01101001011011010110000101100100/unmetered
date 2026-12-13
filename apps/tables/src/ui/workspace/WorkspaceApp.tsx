import {
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  Input,
  Spinner,
  Tip,
  ToastProvider,
  TooltipProvider,
  useToast,
} from "@unmetered/ui";
import {
  ArrowDownAZ,
  ArrowUpZA,
  Check,
  CircleAlert,
  Copy,
  EyeOff,
  Filter,
  FileWarning,
  Info,
  ListX,
  MoreVertical,
  Pencil,
  Redo2,
  Replace,
  RotateCcw,
  Search,
  Sparkles,
  TableProperties,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  deleteRows,
  editCells,
  findReplace,
  moveColumn,
  removeColumns,
  removeDuplicates,
  removeEmptyColumns,
  removeEmptyRows,
  renameColumn,
  setColumnsHidden,
  trimWhitespace,
} from "../../data/dataset";
import { renameCapture, type CaptureMeta } from "../../storage/captures";
import { DataGrid, measureColumns, type GridColumn } from "../DataGrid";
import { SettingsPanel } from "../SettingsPanel";
import { ExportMenu, type ExportSource } from "../export/ExportMenu";
import { toClipboardTsv } from "../../export";
import {
  dimensions,
  errorMessage,
  formatDate,
  hostOf,
  plural,
} from "../lib/format";
import { useExportSettings, useTheme } from "../lib/hooks";
import { useCaptures } from "../lib/useCaptures";
import { ColumnsPopover } from "./ColumnsPopover";
import { RenameField, Sidebar } from "./Sidebar";
import { DedupeDialog, FindReplaceDialog } from "./dialogs";
import { useEditor } from "./useEditor";

function hashId(): string | null {
  const raw = decodeURIComponent(window.location.hash.slice(1));
  return /^[\w-]{1,80}$/.test(raw) ? raw : null;
}

function useHashId(): [string | null, (id: string | null) => void] {
  const [id, setId] = useState(hashId);
  useEffect(() => {
    const sync = () => setId(hashId());
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const navigate = useCallback((next: string | null) => {
    const url = next
      ? `#${encodeURIComponent(next)}`
      : window.location.pathname;
    window.history.replaceState(null, "", url);
    setId(next);
  }, []);
  return [id, navigate];
}

function SaveIndicator({
  state,
  error,
}: {
  state: string;
  error: string | null;
}) {
  if (state === "error")
    return (
      <span
        role="alert"
        className="flex items-center gap-1 text-danger"
        title={error ?? undefined}
      >
        <CircleAlert className="size-3.5" aria-hidden="true" /> Not saved
        {error ? ` — ${error}` : ""}
      </span>
    );
  if (state === "saving" || state === "pending")
    return (
      <span className="flex items-center gap-1.5 text-muted">
        <Spinner className="size-3" label="Saving" /> Saving…
      </span>
    );
  return (
    <span className="flex items-center gap-1 text-muted">
      <Check className="size-3.5 text-accent-fg" aria-hidden="true" /> Saved on
      this device
    </span>
  );
}

function CaptureInfo({ meta }: { meta: CaptureMeta }) {
  return (
    <DropdownMenu>
      <Tip label="About this capture">
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="About this capture"
          >
            <Info />
          </Button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="start" className="w-80 p-3 text-[12.5px]">
        <dl className="grid grid-cols-[88px_1fr] gap-x-3 gap-y-1.5">
          <dt className="text-muted">Source</dt>
          <dd className="min-w-0">
            <span className="block truncate" title={meta.source.title}>
              {meta.source.title || hostOf(meta.source.url)}
            </span>
            <span
              className="block truncate text-subtle"
              title={meta.source.url}
            >
              {meta.source.url}
            </span>
          </dd>
          <dt className="text-muted">Captured</dt>
          <dd>{formatDate(meta.createdAt)}</dd>
          <dt className="text-muted">Updated</dt>
          <dd>{formatDate(meta.updatedAt)}</dd>
          <dt className="text-muted">Original</dt>
          <dd>{dimensions(meta.rowCount, meta.columnCount)}</dd>
          {meta.pages > 1 && (
            <>
              <dt className="text-muted">Pages</dt>
              <dd>{meta.pages}</dd>
            </>
          )}
        </dl>
        {meta.notes?.length ? (
          <ul className="mt-2 space-y-1 border-t border-line pt-2 text-muted">
            {meta.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        ) : null}
        <p className="mt-2 border-t border-line pt-2 text-subtle">
          The source link is stored for reference only; it is never opened
          automatically.
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Editor({
  captureId,
  onMissing,
}: {
  captureId: string;
  onMissing: () => void;
}) {
  const toast = useToast();
  const ed = useEditor(captureId);
  const { dataset, editor, view, setView, rows, columns, selected } = ed;
  const [settings] = useExportSettings();
  const [renamingTitle, setRenamingTitle] = useState(false);
  const [renameColumnKey, setRenameColumnKey] = useState<number | null>(null);
  const [dedupe, setDedupe] = useState(false);
  const [replace, setReplace] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [filterFocus, setFilterFocus] = useState<number | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // Column widths are measured when the set of columns changes, not on every edit.
  const columnSignature =
    dataset?.columns
      .map((column) => `${column.key}:${column.name}`)
      .join("|") ?? "";
  const gridColumns: GridColumn[] = useMemo(
    () => (dataset ? measureColumns(columns, dataset.rows) : []),
    [columnSignature, columns.length],
  );
  const visibleGridColumns = useMemo(() => {
    const byKey = new Map(gridColumns.map((column) => [column.key, column]));
    return columns.map((column) => ({
      ...(byKey.get(column.key) ?? { width: 140 }),
      key: column.key,
      name: column.name || "(untitled)",
    }));
  }, [gridColumns, columns]);

  const announce = (title: string, description?: string) =>
    toast({ title, description });

  // Keyboard shortcuts for undo/redo and search.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.closest(
        "input, textarea, select, [contenteditable=true]",
      );
      const mod = event.ctrlKey || event.metaKey;
      if (!mod) return;
      const key = event.key.toLowerCase();
      if (key === "f" && !event.shiftKey) {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (!typing && key === "z" && !event.shiftKey) {
        event.preventDefault();
        ed.undo();
      } else if (!typing && (key === "y" || (key === "z" && event.shiftKey))) {
        event.preventDefault();
        ed.redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ed.undo, ed.redo]);

  useEffect(() => {
    if (ed.loadError) onMissing();
  }, [ed.loadError, onMissing]);

  if (ed.loading || (!editor && !ed.loadError))
    return (
      <div className="flex flex-1 items-center justify-center" role="status">
        <Spinner className="size-5" label="Opening table" />
      </div>
    );
  if (!editor || !dataset)
    return (
      <EmptyState
        icon={<FileWarning />}
        title="Table unavailable"
        tone="error"
        className="flex-1"
      >
        {ed.loadError}
      </EmptyState>
    );

  const meta = editor.meta;
  const selectedCount = selected.size;
  const filterEntries = Object.entries(view.filters).map(
    ([key, value]) => [Number(key), value] as const,
  );
  const columnByKey = new Map(
    dataset.columns.map((column) => [column.key, column]),
  );

  const source: ExportSource = {
    name: meta.name,
    counts: {
      view: rows.length,
      all: dataset.rows.length,
      selected: selectedCount,
    },
    filtered: ed.filtered,
    columns: dataset.columns,
    getTable: ed.exportTable,
  };

  const setFilter = (key: number, value: string | null) =>
    setView((current) => {
      const filters = { ...current.filters };
      if (value === null) delete filters[key];
      else filters[key] = value;
      return { ...current, filters };
    });

  const toggleSort = (key: number) =>
    setView((current) => ({
      ...current,
      sort:
        current.sort?.key !== key
          ? { key, direction: "asc" }
          : current.sort.direction === "asc"
            ? { key, direction: "desc" }
            : null,
    }));

  const renameTitle = async (name: string | null) => {
    setRenamingTitle(false);
    if (!name || name === meta.name) return;
    try {
      ed.setMeta(await renameCapture(meta.id, name));
    } catch (cause) {
      toast({
        tone: "error",
        title: "Rename failed",
        description: errorMessage(cause, ""),
      });
    }
  };

  const visibleKeys = columns.map((column) => column.key);

  const headerMenu = (column: GridColumn) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          tabIndex={-1}
          aria-label={`Column options for ${column.name}`}
          className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
        >
          <MoreVertical />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuLabel className="truncate">
          {column.name}
        </DropdownMenuLabel>
        <DropdownMenuItem
          onSelect={() =>
            setView((c) => ({
              ...c,
              sort: { key: column.key, direction: "asc" },
            }))
          }
        >
          <ArrowDownAZ /> Sort ascending
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() =>
            setView((c) => ({
              ...c,
              sort: { key: column.key, direction: "desc" },
            }))
          }
        >
          <ArrowUpZA /> Sort descending
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            setFilter(column.key, view.filters[column.key] ?? "");
            setFilterFocus(column.key);
          }}
        >
          <Filter /> Filter…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => setRenameColumnKey(column.key)}>
          <Pencil /> Rename…
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={columns.length <= 1}
          onSelect={() =>
            ed.apply(
              setColumnsHidden(dataset, [column.key], true),
              `Hide ${column.name}`,
            )
          }
        >
          <EyeOff /> Hide
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            const result = removeDuplicates(dataset, [column.key]);
            ed.apply(result.dataset, `Remove duplicates in ${column.name}`);
            announce(
              result.removed
                ? `Removed ${plural(result.removed, "duplicate row")}`
                : "No duplicates found",
            );
          }}
        >
          <ListX /> Remove duplicates by this column
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          destructive
          disabled={dataset.columns.length <= 1}
          onSelect={() => {
            ed.apply(
              removeColumns(dataset, [column.key]),
              `Remove ${column.name}`,
            );
            setFilter(column.key, null);
          }}
        >
          <Trash2 /> Remove column
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const renamingColumn =
    renameColumnKey !== null ? columnByKey.get(renameColumnKey) : undefined;

  return (
    <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      {/* Title bar */}
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        <TableProperties
          className="size-4 shrink-0 text-muted"
          aria-hidden="true"
        />
        <div className="min-w-0 max-w-[460px] shrink">
          {renamingTitle ? (
            <RenameField
              initial={meta.name}
              label="Table name"
              onDone={(name) => void renameTitle(name)}
            />
          ) : (
            <button
              type="button"
              className="block max-w-full truncate rounded px-1 text-left text-[14px] font-semibold outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
              title="Rename"
              onClick={() => setRenamingTitle(true)}
            >
              <h1 className="truncate">{meta.name}</h1>
            </button>
          )}
        </div>
        <CaptureInfo meta={meta} />
        {ed.edited && <Badge className="shrink-0">Edited</Badge>}
        <div className="flex-1" />
        <Tip
          label={ed.undoLabel ? `Undo ${ed.undoLabel}` : "Undo"}
          shortcut="Ctrl Z"
        >
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Undo"
            disabled={!ed.canUndo}
            onClick={ed.undo}
          >
            <Undo2 />
          </Button>
        </Tip>
        <Tip
          label={ed.redoLabel ? `Redo ${ed.redoLabel}` : "Redo"}
          shortcut="Ctrl Y"
        >
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Redo"
            disabled={!ed.canRedo}
            onClick={ed.redo}
          >
            <Redo2 />
          </Button>
        </Tip>
        <Tip label="Discard all edits and restore the captured table">
          <Button
            size="sm"
            variant="ghost"
            aria-label="Reset"
            disabled={!ed.edited}
            onClick={() => setConfirmReset(true)}
          >
            <RotateCcw aria-hidden="true" />
            <span className="@max-[560px]:sr-only">Reset</span>
          </Button>
        </Tip>
        <ExportMenu source={source} />
      </header>

      {/* Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-line bg-panel px-3 py-2">
        <div className="relative w-[240px] @max-[480px]:w-full @[960px]:w-[320px]">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-subtle"
            aria-hidden="true"
          />
          <Input
            ref={searchRef}
            type="search"
            aria-label="Search all visible columns"
            placeholder="Search rows"
            className="h-7 pl-8 text-[12.5px]"
            value={view.search}
            onChange={(event) =>
              setView((c) => ({ ...c, search: event.target.value }))
            }
          />
        </div>
        <ColumnsPopover
          columns={dataset.columns}
          onHidden={(keys, hidden) =>
            ed.apply(
              setColumnsHidden(dataset, keys, hidden),
              hidden ? "Hide column" : "Show columns",
            )
          }
          onMove={(key, to) =>
            ed.apply(moveColumn(dataset, key, to), "Move column")
          }
          onRemove={(key) => {
            ed.apply(removeColumns(dataset, [key]), "Remove column");
            setFilter(key, null);
          }}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost">
              <Sparkles aria-hidden="true" /> Clean up
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-60">
            <DropdownMenuItem
              onSelect={() => {
                const result = trimWhitespace(dataset);
                ed.apply(result.dataset, "Trim whitespace");
                announce(
                  result.changed
                    ? `Trimmed ${plural(result.changed, "cell")}`
                    : "Nothing to trim",
                );
              }}
            >
              Trim whitespace
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                const result = removeEmptyRows(dataset, visibleKeys);
                ed.apply(result.dataset, "Remove empty rows");
                announce(
                  result.removed
                    ? `Removed ${plural(result.removed, "empty row")}`
                    : "No empty rows",
                );
              }}
            >
              Remove empty rows
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                const result = removeEmptyColumns(dataset);
                if (result.removed >= dataset.columns.length) {
                  announce(
                    "Every column is empty",
                    "At least one column must remain.",
                  );
                  return;
                }
                ed.apply(result.dataset, "Remove empty columns");
                announce(
                  result.removed
                    ? `Removed ${plural(result.removed, "empty column")}`
                    : "No empty columns",
                );
              }}
            >
              Remove empty columns
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => {
                const result = removeDuplicates(dataset, visibleKeys);
                ed.apply(result.dataset, "Remove duplicate rows");
                announce(
                  result.removed
                    ? `Removed ${plural(result.removed, "duplicate row")}`
                    : "No duplicate rows",
                );
              }}
            >
              Remove duplicate rows
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDedupe(true)}>
              Remove duplicates by columns…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem shortcut="" onSelect={() => setReplace(true)}>
              <Replace /> Find and replace…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="flex-1" />
        {selectedCount > 0 && (
          <div className="flex items-center gap-1.5 rounded-md bg-accent-soft py-0.5 pl-2.5 pr-1 text-[12.5px]">
            <span className="font-medium">
              {plural(selectedCount, "row")} selected
            </span>
            <Tip label="Copy selected rows (TSV)">
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="Copy selected rows"
                onClick={async () => {
                  const table = ed.exportTable("selected", visibleKeys);
                  try {
                    await navigator.clipboard.writeText(
                      toClipboardTsv(
                        [table.headers, ...table.rows],
                        settings.formulaProtection,
                      ),
                    );
                    announce(`Copied ${plural(table.rows.length, "row")}`);
                  } catch (cause) {
                    toast({
                      tone: "error",
                      title: "Copy failed",
                      description: errorMessage(cause, ""),
                    });
                  }
                }}
              >
                <Copy />
              </Button>
            </Tip>
            <Button
              size="xs"
              variant="ghost"
              className="text-danger"
              onClick={() => {
                ed.apply(
                  deleteRows(dataset, selected),
                  `Delete ${plural(selectedCount, "row")}`,
                );
                ed.setSelected(new Set());
                announce(
                  `Deleted ${plural(selectedCount, "row")}`,
                  "Use Undo to restore them.",
                );
              }}
            >
              <Trash2 aria-hidden="true" /> Delete
            </Button>
            <Tip label="Clear selection">
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="Clear selection"
                onClick={() => ed.setSelected(new Set())}
              >
                <X />
              </Button>
            </Tip>
          </div>
        )}
      </div>

      {/* Active filters */}
      {(filterEntries.length > 0 || view.sort) && (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-line px-3 py-1.5 text-[12px]">
          {view.sort && columnByKey.has(view.sort.key) && (
            <span className="flex h-6 items-center gap-1 rounded-md border border-line bg-surface pl-2 pr-0.5">
              Sorted by{" "}
              <b className="font-medium">
                {columnByKey.get(view.sort.key)?.name}
              </b>
              {view.sort.direction === "asc" ? " ↑" : " ↓"}
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="Clear sort"
                className="size-5"
                onClick={() => setView((c) => ({ ...c, sort: null }))}
              >
                <X />
              </Button>
            </span>
          )}
          {filterEntries.map(([key, value]) => {
            const column = columnByKey.get(key);
            if (!column) return null;
            return (
              <span
                key={key}
                className="flex h-6 items-center gap-1 rounded-md border border-line bg-surface pl-2 pr-0.5"
              >
                <Filter className="size-3 text-muted" aria-hidden="true" />
                <span className="max-w-32 truncate text-muted">
                  {column.name}
                </span>{" "}
                contains
                <input
                  aria-label={`Filter ${column.name}`}
                  autoFocus={filterFocus === key}
                  onFocus={() => setFilterFocus(null)}
                  value={value}
                  onChange={(event) => setFilter(key, event.target.value)}
                  className="h-5 w-28 rounded border border-control bg-panel px-1.5 text-[12px] text-fg outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                />
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={`Remove filter on ${column.name}`}
                  className="size-5"
                  onClick={() => setFilter(key, null)}
                >
                  <X />
                </Button>
              </span>
            );
          })}
          {filterEntries.length > 1 && (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => setView((c) => ({ ...c, filters: {} }))}
            >
              Clear filters
            </Button>
          )}
        </div>
      )}

      <DataGrid
        className="min-h-0 flex-1"
        ariaLabel={meta.name}
        columns={visibleGridColumns}
        rows={rows}
        selectable
        selectedRows={selected}
        onSelectedRowsChange={ed.setSelected}
        editable
        onEditCells={(edits, label) =>
          ed.transform(
            (current) => ({ dataset: editCells(current, edits), result: null }),
            label,
          )
        }
        sort={view.sort}
        onSort={toggleSort}
        renderHeaderMenu={headerMenu}
        onCopy={async (cells, description) => {
          try {
            await navigator.clipboard.writeText(
              toClipboardTsv(cells, settings.formulaProtection),
            );
            announce(`Copied ${description}`);
          } catch (cause) {
            toast({
              tone: "error",
              title: "Copy failed",
              description: errorMessage(cause, ""),
            });
          }
        }}
        empty={
          <EmptyState
            icon={ed.filtered ? <Search /> : <TableProperties />}
            title={ed.filtered ? "No rows match" : "No rows"}
            action={
              ed.filtered ? (
                <Button
                  size="sm"
                  onClick={() =>
                    setView((c) => ({ ...c, search: "", filters: {} }))
                  }
                >
                  Clear search and filters
                </Button>
              ) : ed.canUndo ? (
                <Button size="sm" onClick={ed.undo}>
                  <Undo2 aria-hidden="true" /> Undo
                </Button>
              ) : undefined
            }
          >
            {ed.filtered
              ? "Try a different search or remove a filter."
              : "Every row was removed."}
          </EmptyState>
        }
      />

      {/* Status bar */}
      <footer className="flex h-8 shrink-0 items-center gap-4 whitespace-nowrap border-t border-line bg-panel px-4 text-[11.5px] text-muted">
        <span>
          {ed.filtered
            ? `${rows.length.toLocaleString()} of ${plural(dataset.rows.length, "row")}`
            : plural(dataset.rows.length, "row")}
          {" · "}
          {plural(columns.length, "column")}
          {dataset.columns.length > columns.length &&
            ` (${dataset.columns.length - columns.length} hidden)`}
        </span>
        <span className="hidden truncate xl:inline">
          Double-click or press Enter to edit · Shift-click to select a range
        </span>
        <div className="flex-1" />
        <SaveIndicator state={ed.saveState} error={ed.saveError} />
      </footer>

      <DedupeDialog
        open={dedupe}
        onOpenChange={setDedupe}
        columns={columns}
        onApply={(keys) => {
          const result = removeDuplicates(dataset, keys);
          ed.apply(result.dataset, "Remove duplicates");
          announce(
            result.removed
              ? `Removed ${plural(result.removed, "duplicate row")}`
              : "No duplicate rows",
          );
        }}
      />
      <FindReplaceDialog
        open={replace}
        onOpenChange={setReplace}
        columns={columns}
        filtered={ed.filtered}
        onApply={(request) => {
          const result = findReplace(dataset, {
            ...request,
            rowIds:
              request.scope === "view"
                ? new Set(rows.map((row) => row.id))
                : undefined,
          });
          ed.apply(result.dataset, "Find and replace");
          return result.changed;
        }}
      />
      <Dialog
        open={!!renamingColumn}
        onOpenChange={(open) => !open && setRenameColumnKey(null)}
      >
        {renamingColumn && (
          <DialogContent title="Rename column">
            <form
              className="contents"
              onSubmit={(event) => {
                event.preventDefault();
                const value = String(
                  new FormData(event.currentTarget).get("name") ?? "",
                ).trim();
                if (value && value !== renamingColumn.name)
                  ed.apply(
                    renameColumn(
                      dataset,
                      renamingColumn.key,
                      value.slice(0, 200),
                    ),
                    "Rename column",
                  );
                setRenameColumnKey(null);
              }}
            >
              <DialogBody>
                <Input
                  name="name"
                  aria-label="Column name"
                  defaultValue={renamingColumn.name}
                  autoFocus
                  maxLength={200}
                />
              </DialogBody>
              <DialogFooter>
                <DialogClose asChild>
                  <Button size="sm" type="button">
                    Cancel
                  </Button>
                </DialogClose>
                <Button size="sm" variant="primary" type="submit">
                  Rename
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        )}
      </Dialog>
      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title="Reset to the captured table?"
        description="All edits, removed rows and column changes are discarded. You can still undo this in this tab."
        confirmLabel="Reset"
        onConfirm={() => {
          ed.reset();
          announce("Restored the captured table");
        }}
      />
    </div>
  );
}

function Workspace() {
  useTheme();
  const { captures, error, usage } = useCaptures();
  const [activeId, setActiveId] = useHashId();
  const [view, setView] = useState<"table" | "settings">("table");

  // Open the most recent table when none is specified.
  useEffect(() => {
    if (!activeId && captures?.length && view === "table")
      setActiveId(captures[0].id);
  }, [activeId, captures, view, setActiveId]);

  const activeMeta = captures?.find((capture) => capture.id === activeId);
  useEffect(() => {
    document.title = activeMeta
      ? `${activeMeta.name} · Unmetered Tables`
      : "Unmetered Tables · Workspace";
  }, [activeMeta]);

  const onMissing = useCallback(() => {
    setActiveId(null);
  }, [setActiveId]);

  return (
    <div className="flex h-full min-h-0 bg-bg text-fg">
      <Sidebar
        captures={captures}
        error={error}
        usage={usage}
        activeId={activeId}
        view={view}
        onOpen={(id) => {
          setView("table");
          setActiveId(id);
        }}
        onSettings={() =>
          setView((current) => (current === "settings" ? "table" : "settings"))
        }
      />
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        {view === "settings" ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="flex h-12 items-center border-b border-line px-5">
              <h1 className="text-[14px] font-semibold">Settings</h1>
            </div>
            <SettingsPanel />
          </div>
        ) : activeId && (captures === null || activeMeta) ? (
          <Editor key={activeId} captureId={activeId} onMissing={onMissing} />
        ) : captures === null ? (
          <div
            className="flex flex-1 items-center justify-center"
            role="status"
          >
            <Spinner className="size-5" label="Loading" />
          </div>
        ) : (
          <EmptyState
            icon={<TableProperties />}
            title="No saved tables"
            className="flex-1"
          >
            Open Unmetered Tables on a page that contains a table, then choose
            Save. Saved tables stay on this device until you delete them.
          </EmptyState>
        )}
      </main>
    </div>
  );
}

export function WorkspaceApp() {
  return (
    <TooltipProvider>
      <ToastProvider>
        <Workspace />
      </ToastProvider>
    </TooltipProvider>
  );
}
