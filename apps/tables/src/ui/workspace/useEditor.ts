import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TableData } from "../../core/types";
import {
  fromTable,
  fromWorking,
  toTable,
  toWorking,
  visibleColumns,
  type Dataset,
  type Row,
} from "../../data/dataset";
import {
  createHistory,
  push,
  redo,
  undo,
  type History,
} from "../../data/history";
import {
  EMPTY_VIEW,
  computeView,
  isFiltered,
  type ViewState,
} from "../../data/view";
import {
  getCapture,
  saveWorking,
  type CaptureMeta,
} from "../../storage/captures";
import { errorMessage } from "../lib/format";
import { useDebounced } from "../lib/hooks";
import type { ExportScope } from "../export/ExportMenu";

export type SaveState = "saved" | "pending" | "saving" | "error";

export interface EditorState {
  meta: CaptureMeta;
  original: TableData;
  history: History<Dataset>;
  pristine: Dataset;
}

const PERSIST_DELAY = 700;

export function useEditor(captureId: string | null) {
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [view, setView] = useState<ViewState>(EMPTY_VIEW);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const lastPersisted = useRef<Dataset | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingFlush = useRef<(() => void) | null>(null);

  useEffect(() => {
    let active = true;
    setEditor(null);
    setView(EMPTY_VIEW);
    setSelected(new Set());
    setSaveState("saved");
    setSaveError(null);
    setLoadError(null);
    if (!captureId) return;
    setLoading(true);
    getCapture(captureId)
      .then((result) => {
        if (!active) return;
        if (!result) {
          setLoadError("This saved table no longer exists.");
          return;
        }
        const pristine = fromTable(result.record.original);
        const present = result.record.working
          ? fromWorking(result.record.working)
          : pristine;
        lastPersisted.current = present;
        setEditor({
          meta: result.meta,
          original: result.record.original,
          history: createHistory(present),
          pristine,
        });
      })
      .catch(
        (error: unknown) =>
          active &&
          setLoadError(errorMessage(error, "Could not open this table.")),
      )
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [captureId]);

  const dataset = editor?.history.present ?? null;

  // Persist intentional edits (debounced). Undoing back to the original clears them.
  useEffect(() => {
    if (!editor || !dataset || dataset === lastPersisted.current) return;
    setSaveState("pending");
    clearTimeout(timer.current);
    const id = editor.meta.id;
    const target = dataset;
    const flush = () => {
      pendingFlush.current = null;
      clearTimeout(timer.current);
      setSaveState("saving");
      const working = target === editor.pristine ? null : toWorking(target);
      saveWorking(id, working)
        .then((meta) => {
          lastPersisted.current = target;
          setSaveError(null);
          setSaveState((state) => (state === "saving" ? "saved" : state));
          setEditor((current) =>
            current && current.meta.id === id ? { ...current, meta } : current,
          );
        })
        .catch((error: unknown) => {
          setSaveState("error");
          setSaveError(errorMessage(error, "Changes could not be saved."));
        });
    };
    pendingFlush.current = flush;
    timer.current = setTimeout(flush, PERSIST_DELAY);
    return () => clearTimeout(timer.current);
  }, [dataset, editor]);

  // Warn before leaving while an edit is still being written.
  useEffect(() => {
    if (saveState !== "pending" && saveState !== "saving") return;
    const warn = (event: BeforeUnloadEvent) => {
      pendingFlush.current?.();
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saveState]);

  // Best effort: write pending edits when the tab is hidden or closed.
  useEffect(() => {
    const flush = () => {
      if (document.visibilityState === "hidden") pendingFlush.current?.();
    };
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("pagehide", () => pendingFlush.current?.());
    return () => document.removeEventListener("visibilitychange", flush);
  }, []);

  const apply = useCallback((next: Dataset, label: string) => {
    setEditor((current) =>
      current && next !== current.history.present
        ? { ...current, history: push(current.history, next, label) }
        : current,
    );
  }, []);

  /** Runs a transform against the latest dataset. */
  const transform = useCallback(
    <T>(
      fn: (dataset: Dataset) => { dataset: Dataset; result: T },
      label: string,
    ): T | undefined => {
      let output: T | undefined;
      setEditor((current) => {
        if (!current) return current;
        const { dataset: next, result } = fn(current.history.present);
        output = result;
        return next === current.history.present
          ? current
          : { ...current, history: push(current.history, next, label) };
      });
      return output;
    },
    [],
  );

  const doUndo = useCallback(() => {
    setEditor((current) =>
      current ? { ...current, history: undo(current.history) } : current,
    );
  }, []);
  const doRedo = useCallback(() => {
    setEditor((current) =>
      current ? { ...current, history: redo(current.history) } : current,
    );
  }, []);
  const reset = useCallback(() => {
    setEditor((current) =>
      current && current.history.present !== current.pristine
        ? {
            ...current,
            history: push(
              current.history,
              current.pristine,
              "Reset to original",
            ),
          }
        : current,
    );
    setView(EMPTY_VIEW);
    setSelected(new Set());
  }, []);

  const debouncedSearch = useDebounced(view.search, 150);
  const effectiveView = useMemo(
    () => ({ ...view, search: debouncedSearch }),
    [view, debouncedSearch],
  );
  const columns = useMemo(
    () => (dataset ? visibleColumns(dataset) : []),
    [dataset],
  );
  const rows: Row[] = useMemo(
    () => (dataset ? computeView(dataset, effectiveView, columns) : []),
    [dataset, effectiveView, columns],
  );

  // Drop selections for rows that no longer exist.
  useEffect(() => {
    if (!dataset || !selected.size) return;
    const ids = new Set(dataset.rows.map((row) => row.id));
    let stale = false;
    for (const id of selected) if (!ids.has(id)) stale = true;
    if (stale) setSelected(new Set([...selected].filter((id) => ids.has(id))));
  }, [dataset, selected]);

  const exportTable = useCallback(
    (scope: ExportScope, keys: number[]): TableData => {
      if (!dataset) return { headers: [], rows: [] };
      const byKey = new Map(
        dataset.columns.map((column) => [column.key, column]),
      );
      const exportColumns = keys
        .map((key) => byKey.get(key))
        .filter((column) => !!column);
      let source: Row[];
      if (scope === "all")
        source = computeView(
          dataset,
          { ...EMPTY_VIEW, sort: view.sort },
          columns,
        );
      else if (scope === "selected") {
        // Selected rows in the current display order (sorting applies).
        const ordered = computeView(
          dataset,
          { ...EMPTY_VIEW, sort: view.sort },
          columns,
        );
        source = ordered.filter((row) => selected.has(row.id));
      } else source = computeView(dataset, view, columns);
      return toTable(dataset, { columns: exportColumns, rows: source });
    },
    [dataset, view, columns, selected],
  );

  return {
    editor,
    dataset,
    loading,
    loadError,
    view,
    setView,
    filtered: isFiltered(effectiveView),
    columns,
    rows,
    selected,
    setSelected,
    apply,
    transform,
    undo: doUndo,
    redo: doRedo,
    reset,
    canUndo: !!editor?.history.past.length,
    canRedo: !!editor?.history.future.length,
    undoLabel: editor?.history.labels.at(-1),
    redoLabel: editor?.history.futureLabels[0],
    edited: !!editor && dataset !== editor.pristine,
    saveState,
    saveError,
    exportTable,
    setMeta: (meta: CaptureMeta) =>
      setEditor((current) => (current ? { ...current, meta } : current)),
  };
}
