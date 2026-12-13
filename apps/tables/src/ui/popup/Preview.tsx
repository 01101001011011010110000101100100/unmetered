import { Button, EmptyState, Progress, Spinner, Tip } from "@unmetered/ui";
import {
  BookmarkPlus,
  CircleAlert,
  Info,
  Layers,
  MousePointerClick,
} from "lucide-react";
import { useMemo } from "react";
import type { CandidateMeta } from "../../core/types";
import type { Row } from "../../data/dataset";
import { DataGrid, measureColumns } from "../DataGrid";
import { ExportMenu, type ExportSource } from "../export/ExportMenu";
import { formatDuration, plural } from "../lib/format";
import type { ExtractionState } from "./usePageSession";

export function Preview({
  extraction,
  candidate,
  onCancel,
  onRetry,
  onSave,
  onCollect,
  saving,
  savedId,
  onOpenSaved,
}: {
  extraction: ExtractionState | null;
  candidate: CandidateMeta | null;
  onCancel: () => void;
  onRetry: () => void;
  onSave: () => void;
  onCollect: () => void;
  saving: boolean;
  savedId: string | null;
  onOpenSaved: () => void;
}) {
  const table = extraction?.status === "ready" ? extraction.table : undefined;
  const rows: Row[] = useMemo(
    () => (table ? table.rows.map((cells, id) => ({ id, cells })) : []),
    [table],
  );
  const columns = useMemo(
    () =>
      table
        ? measureColumns(
            table.headers.map((name, key) => ({ key, name })),
            rows,
          )
        : [],
    [table, rows],
  );
  const name =
    extraction?.id === "collection"
      ? (table?.caption ?? "Collected table")
      : (candidate?.name ?? table?.caption ?? "Table");
  const source: ExportSource | null = useMemo(
    () =>
      table
        ? {
            name,
            counts: {
              view: table.rows.length,
              all: table.rows.length,
              selected: 0,
            },
            filtered: false,
            columns: table.headers.map((header, key) => ({
              key,
              name: header,
              hidden: false,
            })),
            getTable: (_scope, keys) => ({
              headers: keys.map((key) => table.headers[key]),
              rows: table.rows.map((row) => keys.map((key) => row[key])),
            }),
          }
        : null,
    [table, name],
  );

  if (!extraction)
    return (
      <EmptyState
        icon={<MousePointerClick />}
        title="Choose a table"
        className="h-full"
      >
        Select a table from the list to preview it. Numbers match the outlines
        on the page.
      </EmptyState>
    );

  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      aria-label="Preview"
    >
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
        <div className="min-w-0 flex-1">
          <h2
            className="truncate text-[13px] font-semibold"
            dir="auto"
            title={name}
          >
            {name}
          </h2>
          <p className="truncate text-[11.5px] tabular text-subtle">
            {table
              ? `${plural(table.rowCount, "row")} × ${plural(table.columnCount, "column")}${extraction.pages && extraction.pages > 1 ? ` · ${plural(extraction.pages, "page")}` : ""}`
              : candidate
                ? `About ${plural(candidate.rows, "row")} × ${plural(candidate.columns, "column")}`
                : "Collected rows"}
          </p>
        </div>
        {extraction.id !== "collection" && (
          <Tip label="Collect rows across several pages">
            <Button
              size="sm"
              variant="ghost"
              onClick={onCollect}
              disabled={!candidate}
            >
              <Layers aria-hidden="true" />
              Pages
            </Button>
          </Tip>
        )}
        {savedId ? (
          <Button size="sm" onClick={onOpenSaved}>
            <BookmarkPlus aria-hidden="true" />
            Open saved
          </Button>
        ) : (
          <Tip label="Keep a copy on this device to edit later">
            <Button size="sm" onClick={onSave} disabled={!table || saving}>
              {saving ? <Spinner /> : <BookmarkPlus aria-hidden="true" />}
              Save
            </Button>
          </Tip>
        )}
        <ExportMenu source={source} size="sm" />
      </div>
      <div className="relative min-h-0 flex-1">
        {extraction.status === "loading" && (
          <div
            className="flex h-full flex-col items-center justify-center gap-3 px-10"
            role="status"
          >
            <Spinner className="size-5" label="Reading table" />
            <p className="text-[13px] font-medium">Reading table…</p>
            <div className="w-64 space-y-1.5">
              <Progress
                label="Extraction progress"
                value={
                  extraction.progress
                    ? extraction.progress.done /
                      Math.max(1, extraction.progress.total)
                    : undefined
                }
              />
              <p className="text-center text-[11.5px] tabular text-subtle">
                {extraction.progress
                  ? `${extraction.progress.done.toLocaleString()} of ${extraction.progress.total.toLocaleString()} rows`
                  : "Starting…"}
              </p>
            </div>
            <Button size="sm" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          </div>
        )}
        {extraction.status === "error" && (
          <EmptyState
            icon={<CircleAlert />}
            tone="error"
            title="Couldn't read this table"
            className="h-full"
            action={
              <Button size="sm" onClick={onRetry}>
                Try again
              </Button>
            }
          >
            {extraction.error}
          </EmptyState>
        )}
        {table && (
          <DataGrid
            ariaLabel={`Preview of ${name}`}
            columns={columns}
            rows={rows}
            empty={
              <EmptyState icon={<Info />} title="No data rows">
                This table only has header cells. It may be used for page layout
                or navigation.
              </EmptyState>
            }
          />
        )}
      </div>
      <footer className="flex h-7 shrink-0 items-center gap-3 border-t border-line bg-panel px-3 text-[11.5px] tabular text-subtle">
        {table ? (
          <>
            <span>{plural(table.rowCount, "row")}</span>
            <span>{plural(table.columnCount, "column")}</span>
            {extraction.elapsedMs !== undefined && (
              <span>Read in {formatDuration(extraction.elapsedMs)}</span>
            )}
            {table.notes?.[0] && (
              <span
                className="min-w-0 truncate text-warning"
                title={table.notes.join("\n")}
              >
                {table.notes[0]}
              </span>
            )}
          </>
        ) : (
          <span>{extraction.status === "loading" ? "Working…" : ""}</span>
        )}
        <span className="ml-auto shrink-0">Processed on this device</span>
      </footer>
    </section>
  );
}
