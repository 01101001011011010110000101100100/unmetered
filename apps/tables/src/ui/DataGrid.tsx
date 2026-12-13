import { Checkbox, cn } from "@unmetered/ui";
import { ArrowDown, ArrowUp } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import type { Row } from "../data/dataset";
import type { SortDirection } from "../data/view";

export const ROW_HEIGHT = 30;
export const HEADER_HEIGHT = 34;
const ROW_H = ROW_HEIGHT;
const OVERSCAN_ROWS = 8;
const OVERSCAN_PX = 240;
const MIN_WIDTH = 56;
const MAX_WIDTH = 640;

export interface GridColumn {
  key: number;
  name: string;
  width: number;
}

export interface CellPosition {
  row: number;
  col: number;
}

export interface DataGridProps {
  columns: GridColumn[];
  rows: Row[];
  ariaLabel: string;
  selectable?: boolean;
  selectedRows?: ReadonlySet<number>;
  onSelectedRowsChange?: (rows: Set<number>) => void;
  editable?: boolean;
  onEditCells?: (
    edits: { rowId: number; key: number; value: string }[],
    label: string,
  ) => void;
  sort?: { key: number; direction: SortDirection } | null;
  onSort?: (key: number) => void;
  renderHeaderMenu?: (column: GridColumn) => ReactNode;
  onCopy?: (rows: string[][], description: string) => void;
  onActiveChange?: (position: CellPosition | null) => void;
  empty?: ReactNode;
  className?: string;
}

/** Default column width from the header and a bounded sample of values. */
export function measureColumns(
  headers: { key: number; name: string }[],
  rows: Row[],
): GridColumn[] {
  const sample = rows.slice(0, 200);
  return headers.map((header) => {
    let longest = header.name.length + 3;
    for (const row of sample) {
      const value = row.cells[header.key] ?? "";
      const line =
        value.length > 80
          ? 80
          : value.indexOf("\n") >= 0
            ? value.indexOf("\n")
            : value.length;
      if (line > longest) longest = line;
    }
    return {
      key: header.key,
      name: header.name,
      width: Math.max(80, Math.min(320, Math.round(longest * 7.2 + 24))),
    };
  });
}

interface Range {
  r1: number;
  r2: number;
  c1: number;
  c2: number;
}

function normalize(a: CellPosition, b: CellPosition): Range {
  return {
    r1: Math.min(a.row, b.row),
    r2: Math.max(a.row, b.row),
    c1: Math.min(a.col, b.col),
    c2: Math.max(a.col, b.col),
  };
}

export function DataGrid({
  columns,
  rows,
  ariaLabel,
  selectable = false,
  selectedRows,
  onSelectedRowsChange,
  editable = false,
  onEditCells,
  sort,
  onSort,
  renderHeaderMenu,
  onCopy,
  onActiveChange,
  empty,
  className,
}: DataGridProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [viewport, setViewport] = useState({
    top: 0,
    left: 0,
    width: 800,
    height: 400,
  });
  const [widths, setWidths] = useState<Record<number, number>>({});
  const [active, setActive] = useState<CellPosition | null>(null);
  const [anchor, setAnchor] = useState<CellPosition | null>(null);
  const [editing, setEditing] = useState<{
    pos: CellPosition;
    value: string;
  } | null>(null);
  const dragging = useRef(false);
  const lastRowClick = useRef<number | null>(null);
  const gridId = useRef(`g${Math.random().toString(36).slice(2, 8)}`).current;

  const gutter = selectable ? 72 : 52;
  const columnWidths = useMemo(
    () => columns.map((column) => widths[column.key] ?? column.width),
    [columns, widths],
  );
  const offsets = useMemo(() => {
    const result = new Array<number>(columns.length + 1);
    result[0] = 0;
    for (let i = 0; i < columns.length; i++)
      result[i + 1] = result[i] + columnWidths[i];
    return result;
  }, [columns.length, columnWidths]);
  const totalWidth = gutter + offsets[columns.length];
  const totalHeight = HEADER_HEIGHT + rows.length * ROW_H;

  // Keep the active cell within bounds when data changes.
  useEffect(() => {
    setActive((current) => {
      if (!current) return current;
      if (!rows.length || !columns.length) return null;
      const row = Math.min(current.row, rows.length - 1);
      const col = Math.min(current.col, columns.length - 1);
      return row === current.row && col === current.col
        ? current
        : { row, col };
    });
    setAnchor((current) =>
      current && (current.row >= rows.length || current.col >= columns.length)
        ? null
        : current,
    );
  }, [rows.length, columns.length]);

  useEffect(() => onActiveChange?.(active), [active, onActiveChange]);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      setViewport({
        top: element.scrollTop,
        left: element.scrollLeft,
        width: element.clientWidth,
        height: element.clientHeight,
      });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    element.addEventListener("scroll", schedule, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener("scroll", schedule);
      observer.disconnect();
    };
  }, []);

  const firstRow = Math.max(
    0,
    Math.floor((viewport.top - HEADER_HEIGHT) / ROW_H) - OVERSCAN_ROWS,
  );
  const lastRow = Math.min(
    rows.length,
    Math.ceil((viewport.top + viewport.height) / ROW_H) + OVERSCAN_ROWS,
  );
  const startX = viewport.left - OVERSCAN_PX;
  const endX = viewport.left + viewport.width - gutter + OVERSCAN_PX;
  let firstCol = 0;
  while (firstCol < columns.length && offsets[firstCol + 1] < startX)
    firstCol++;
  let lastCol = firstCol;
  while (lastCol < columns.length && offsets[lastCol] < endX) lastCol++;

  const range = active ? normalize(anchor ?? active, active) : null;
  const singleCell = !range || (range.r1 === range.r2 && range.c1 === range.c2);

  const scrollIntoView = useCallback(
    (pos: CellPosition) => {
      const element = scroller.current;
      if (!element) return;
      const top = HEADER_HEIGHT + pos.row * ROW_H;
      if (top - HEADER_HEIGHT < element.scrollTop)
        element.scrollTop = top - HEADER_HEIGHT;
      else if (top + ROW_H > element.scrollTop + element.clientHeight)
        element.scrollTop = top + ROW_H - element.clientHeight;
      const left = offsets[pos.col];
      const right = offsets[pos.col + 1];
      const visibleWidth = element.clientWidth - gutter;
      if (left < element.scrollLeft) element.scrollLeft = left;
      else if (right > element.scrollLeft + visibleWidth)
        element.scrollLeft = right - visibleWidth;
    },
    [offsets, gutter],
  );

  const moveTo = useCallback(
    (pos: CellPosition, extend: boolean) => {
      if (!rows.length || !columns.length) return;
      const next = {
        row: Math.max(0, Math.min(rows.length - 1, pos.row)),
        col: Math.max(0, Math.min(columns.length - 1, pos.col)),
      };
      if (extend) setAnchor((current) => current ?? active ?? next);
      else setAnchor(null);
      setActive(next);
      scrollIntoView(next);
    },
    [rows.length, columns.length, active, scrollIntoView],
  );

  // Focusing the grid blurs the editor, whose blur handler would commit a
  // second time (or commit a cancelled edit); each editor closes only once.
  const editClosed = useRef(false);
  const commitEdit = useCallback(
    (move?: CellPosition) => {
      if (!editing || editClosed.current) return;
      editClosed.current = true;
      const row = rows[editing.pos.row];
      const column = columns[editing.pos.col];
      if (row && column && (row.cells[column.key] ?? "") !== editing.value)
        onEditCells?.(
          [{ rowId: row.id, key: column.key, value: editing.value }],
          "Edit cell",
        );
      setEditing(null);
      scroller.current?.focus({ preventScroll: true });
      if (move) moveTo(move, false);
    },
    [editing, rows, columns, onEditCells, moveTo],
  );

  const startEdit = (pos: CellPosition, initial?: string) => {
    if (!editable) return;
    const row = rows[pos.row];
    const column = columns[pos.col];
    if (!row || !column) return;
    scrollIntoView(pos);
    editClosed.current = false;
    setEditing({ pos, value: initial ?? row.cells[column.key] ?? "" });
  };

  useEffect(() => {
    if (!editing) return;
    const element = editor.current;
    if (!element) return;
    element.focus({ preventScroll: true });
    const end = element.value.length;
    element.setSelectionRange(end, end);
    // Focus only when an editor opens or moves, not on every keystroke.
  }, [editing?.pos.row, editing?.pos.col]);

  const selectedRange = (): Range | null => {
    if (!range) return null;
    return range;
  };

  const copySelection = () => {
    if (!onCopy || !columns.length) return;
    const current = selectedRange();
    if ((!current || singleCell) && selectedRows && selectedRows.size > 0) {
      const chosen = rows.filter((row) => selectedRows.has(row.id));
      onCopy(
        [
          columns.map((c) => c.name),
          ...chosen.map((row) => columns.map((c) => row.cells[c.key] ?? "")),
        ],
        `${chosen.length.toLocaleString()} ${chosen.length === 1 ? "row" : "rows"}`,
      );
      return;
    }
    if (!current) return;
    const output: string[][] = [];
    for (let r = current.r1; r <= current.r2; r++) {
      const row = rows[r];
      const values: string[] = [];
      for (let c = current.c1; c <= current.c2; c++)
        values.push(row.cells[columns[c].key] ?? "");
      output.push(values);
    }
    const cells = (current.r2 - current.r1 + 1) * (current.c2 - current.c1 + 1);
    onCopy(
      output,
      `${cells.toLocaleString()} ${cells === 1 ? "cell" : "cells"}`,
    );
  };

  const toggleRow = (index: number, mode: "single" | "toggle" | "range") => {
    if (!selectable || !onSelectedRowsChange) return;
    const row = rows[index];
    if (!row) return;
    const next = new Set(mode === "single" ? [] : (selectedRows ?? []));
    if (mode === "range" && lastRowClick.current !== null) {
      const [a, b] = [lastRowClick.current, index].sort((x, y) => x - y);
      for (let i = a; i <= b; i++) if (rows[i]) next.add(rows[i].id);
    } else if (mode === "toggle" || mode === "single") {
      if (mode === "toggle" && next.has(row.id)) next.delete(row.id);
      else if (
        mode === "single" &&
        selectedRows?.size === 1 &&
        selectedRows.has(row.id)
      )
        next.clear();
      else next.add(row.id);
    }
    lastRowClick.current = index;
    onSelectedRowsChange(next);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (editing || event.target !== scroller.current) return;
    const mod = event.ctrlKey || event.metaKey;
    const pos = active ?? { row: 0, col: 0 };
    const page = Math.max(
      1,
      Math.floor((scroller.current?.clientHeight ?? 300) / ROW_H) - 1,
    );
    const shift = event.shiftKey;
    const keys: Record<string, () => void> = {
      ArrowDown: () =>
        moveTo(
          { row: mod ? rows.length - 1 : pos.row + 1, col: pos.col },
          shift,
        ),
      ArrowUp: () =>
        moveTo({ row: mod ? 0 : pos.row - 1, col: pos.col }, shift),
      ArrowRight: () =>
        moveTo(
          { row: pos.row, col: mod ? columns.length - 1 : pos.col + 1 },
          shift,
        ),
      ArrowLeft: () =>
        moveTo({ row: pos.row, col: mod ? 0 : pos.col - 1 }, shift),
      PageDown: () => moveTo({ row: pos.row + page, col: pos.col }, shift),
      PageUp: () => moveTo({ row: pos.row - page, col: pos.col }, shift),
      Home: () => moveTo({ row: mod ? 0 : pos.row, col: 0 }, shift),
      End: () =>
        moveTo(
          { row: mod ? rows.length - 1 : pos.row, col: columns.length - 1 },
          shift,
        ),
      Tab: () =>
        moveTo({ row: pos.row, col: pos.col + (shift ? -1 : 1) }, false),
    };
    if (keys[event.key]) {
      if (
        event.key === "Tab" &&
        ((shift && pos.col === 0) || (!shift && pos.col >= columns.length - 1))
      )
        return; // Let focus leave the grid.
      event.preventDefault();
      keys[event.key]();
      return;
    }
    if (mod && event.key.toLowerCase() === "c") {
      event.preventDefault();
      copySelection();
      return;
    }
    if (mod && event.key.toLowerCase() === "a") {
      event.preventDefault();
      if (!rows.length || !columns.length) return;
      setAnchor({ row: 0, col: 0 });
      setActive({ row: rows.length - 1, col: columns.length - 1 });
      return;
    }
    if (event.key === "Escape") {
      if (anchor) {
        event.preventDefault();
        setAnchor(null);
      }
      return;
    }
    if (event.key === " " && shift && active) {
      event.preventDefault();
      toggleRow(active.row, "toggle");
      return;
    }
    if (!active || !editable) return;
    if (event.key === "Enter" || event.key === "F2") {
      event.preventDefault();
      startEdit(active);
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && range) {
      event.preventDefault();
      const edits: { rowId: number; key: number; value: string }[] = [];
      for (let r = range.r1; r <= range.r2; r++)
        for (let c = range.c1; c <= range.c2; c++)
          edits.push({ rowId: rows[r].id, key: columns[c].key, value: "" });
      onEditCells?.(edits, edits.length === 1 ? "Clear cell" : "Clear cells");
      return;
    }
    if (event.key.length === 1 && !mod && !event.altKey) {
      event.preventDefault();
      startEdit(active, event.key);
    }
  };

  useEffect(() => {
    const stop = () => (dragging.current = false);
    window.addEventListener("pointerup", stop);
    return () => window.removeEventListener("pointerup", stop);
  }, []);

  const startResize = (
    event: React.PointerEvent,
    column: GridColumn,
    index: number,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const startXPos = event.clientX;
    const initial = columnWidths[index];
    const move = (e: PointerEvent) => {
      const width = Math.max(
        MIN_WIDTH,
        Math.min(MAX_WIDTH, initial + e.clientX - startXPos),
      );
      setWidths((current) => ({ ...current, [column.key]: width }));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const allSelected =
    !!selectedRows &&
    rows.length > 0 &&
    rows.every((row) => selectedRows.has(row.id));
  const someSelected = !!selectedRows && selectedRows.size > 0 && !allSelected;
  const visibleCols = columns.slice(firstCol, lastCol);
  const leftPad = offsets[firstCol];
  const activeId = active ? `${gridId}-${active.row}-${active.col}` : undefined;

  return (
    <div
      ref={scroller}
      role="grid"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-rowcount={rows.length + 1}
      aria-colcount={columns.length + 1}
      aria-multiselectable={selectable || undefined}
      aria-readonly={!editable || undefined}
      aria-activedescendant={activeId}
      onKeyDown={onKeyDown}
      onFocus={() => {
        if (!active && rows.length && columns.length)
          setActive({ row: 0, col: 0 });
      }}
      className={cn(
        "relative h-full min-h-0 overflow-auto overscroll-contain bg-bg text-[12.5px] text-fg outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ring)]",
        className,
      )}
    >
      <div
        className="relative"
        style={{
          width: totalWidth,
          height: Math.max(totalHeight, HEADER_HEIGHT),
        }}
      >
        <div
          role="row"
          aria-rowindex={1}
          className="sticky top-0 z-20 flex border-b border-line-strong bg-[var(--grid-header)]"
          style={{ height: HEADER_HEIGHT, width: totalWidth }}
        >
          <div
            role="columnheader"
            aria-colindex={1}
            className="sticky left-0 z-30 flex shrink-0 items-center gap-2 border-r border-line bg-[var(--grid-header)] pl-2.5 text-[11px] font-medium text-subtle"
            style={{ width: gutter }}
          >
            {selectable && (
              <Checkbox
                aria-label={
                  allSelected ? "Clear row selection" : "Select all rows"
                }
                checked={
                  allSelected ? true : someSelected ? "indeterminate" : false
                }
                onCheckedChange={() =>
                  onSelectedRowsChange?.(
                    allSelected
                      ? new Set()
                      : new Set(rows.map((row) => row.id)),
                  )
                }
              />
            )}
            <span aria-hidden="true">#</span>
          </div>
          <div className="shrink-0" style={{ width: leftPad }} />
          {visibleCols.map((column, i) => {
            const index = firstCol + i;
            const sorted = sort?.key === column.key ? sort.direction : null;
            return (
              <div
                key={column.key}
                role="columnheader"
                aria-colindex={index + 2}
                aria-sort={
                  sorted === "asc"
                    ? "ascending"
                    : sorted === "desc"
                      ? "descending"
                      : undefined
                }
                className={cn(
                  "group relative flex shrink-0 items-center border-r border-line pl-2.5 pr-1 font-medium",
                  range &&
                    index >= range.c1 &&
                    index <= range.c2 &&
                    "bg-[var(--grid-select)]",
                )}
                style={{ width: columnWidths[index] }}
                title={column.name}
              >
                <button
                  type="button"
                  tabIndex={-1}
                  className="flex min-w-0 flex-1 items-center gap-1 text-left outline-none"
                  onClick={() => onSort?.(column.key)}
                  disabled={!onSort}
                >
                  <span className="truncate" dir="auto">
                    {column.name}
                  </span>
                  {sorted &&
                    (sorted === "asc" ? (
                      <ArrowUp
                        className="size-3.5 shrink-0 text-accent-fg"
                        aria-hidden="true"
                      />
                    ) : (
                      <ArrowDown
                        className="size-3.5 shrink-0 text-accent-fg"
                        aria-hidden="true"
                      />
                    ))}
                </button>
                {renderHeaderMenu?.(column)}
                <span
                  aria-hidden="true"
                  onPointerDown={(event) => startResize(event, column, index)}
                  onDoubleClick={() =>
                    setWidths((current) => {
                      const next = { ...current };
                      delete next[column.key];
                      return next;
                    })
                  }
                  className="absolute -right-1 top-0 z-10 h-full w-2 cursor-col-resize hover:bg-[var(--accent)]/40"
                />
              </div>
            );
          })}
        </div>
        {rows.length === 0 && empty && (
          <div
            className="sticky left-0 flex items-center justify-center"
            style={{
              width: viewport.width,
              height: Math.max(160, viewport.height - HEADER_HEIGHT),
            }}
          >
            {empty}
          </div>
        )}
        {rows.slice(firstRow, lastRow).map((row, i) => {
          const index = firstRow + i;
          const rowSelected = selectedRows?.has(row.id) ?? false;
          const inRange = range && index >= range.r1 && index <= range.r2;
          return (
            <div
              key={row.id}
              role="row"
              aria-rowindex={index + 2}
              aria-selected={selectable ? rowSelected : undefined}
              className={cn(
                "absolute left-0 flex border-b border-[var(--grid-line)]",
                index % 2 === 1 ? "bg-[var(--grid-alt)]" : "bg-bg",
                rowSelected && "!bg-[var(--grid-select)]",
              )}
              style={{
                top: HEADER_HEIGHT + index * ROW_H,
                height: ROW_H,
                width: totalWidth,
              }}
            >
              <div
                role="rowheader"
                aria-colindex={1}
                className={cn(
                  "sticky left-0 z-10 flex shrink-0 items-center gap-2 border-r border-line pl-2.5 text-[11.5px] tabular text-subtle",
                  rowSelected
                    ? "bg-[color-mix(in_srgb,var(--accent)_22%,var(--grid-header))]"
                    : "bg-[var(--grid-header)]",
                  inRange && !rowSelected && "text-fg",
                )}
                style={{ width: gutter }}
                onMouseDown={(event) => {
                  if (!selectable) return;
                  event.preventDefault();
                  scroller.current?.focus({ preventScroll: true });
                  toggleRow(
                    index,
                    event.shiftKey
                      ? "range"
                      : event.ctrlKey || event.metaKey
                        ? "toggle"
                        : "single",
                  );
                }}
              >
                {selectable && (
                  <Checkbox
                    tabIndex={-1}
                    aria-label={`Select row ${index + 1}`}
                    checked={rowSelected}
                    onMouseDown={(event) => event.stopPropagation()}
                    onCheckedChange={() => toggleRow(index, "toggle")}
                  />
                )}
                {(index + 1).toLocaleString()}
              </div>
              <div className="shrink-0" style={{ width: leftPad }} />
              {visibleCols.map((column, j) => {
                const col = firstCol + j;
                const value = row.cells[column.key] ?? "";
                const isActive = active?.row === index && active.col === col;
                const selected =
                  inRange &&
                  range &&
                  col >= range.c1 &&
                  col <= range.c2 &&
                  !singleCell;
                return (
                  <div
                    key={column.key}
                    id={`${gridId}-${index}-${col}`}
                    role="gridcell"
                    aria-colindex={col + 2}
                    aria-selected={isActive || !!selected}
                    dir="auto"
                    title={
                      value.length > 24 || value.includes("\n")
                        ? value.slice(0, 2000)
                        : undefined
                    }
                    className={cn(
                      "relative shrink-0 cursor-default truncate border-r border-[var(--grid-line)] px-2.5 leading-[29px]",
                      selected && "bg-[var(--grid-select)]",
                      isActive &&
                        "outline-2 -outline-offset-2 outline-[var(--grid-select-line)] outline",
                    )}
                    style={{ width: columnWidths[col] }}
                    onMouseDown={(event) => {
                      if (event.button !== 0) return;
                      if (editing) commitEdit();
                      dragging.current = true;
                      moveTo({ row: index, col }, event.shiftKey);
                    }}
                    onMouseEnter={() => {
                      if (!dragging.current || !active) return;
                      setAnchor((current) => current ?? active);
                      setActive({ row: index, col });
                    }}
                    onDoubleClick={() => startEdit({ row: index, col })}
                  >
                    {value}
                  </div>
                );
              })}
            </div>
          );
        })}
        {editing && (
          <textarea
            ref={editor}
            aria-label={`Edit ${columns[editing.pos.col]?.name ?? "cell"}, row ${editing.pos.row + 1}`}
            dir="auto"
            value={editing.value}
            onChange={(event) =>
              setEditing({ pos: editing.pos, value: event.target.value })
            }
            onBlur={() => commitEdit()}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === "Escape") {
                event.preventDefault();
                editClosed.current = true;
                setEditing(null);
                scroller.current?.focus({ preventScroll: true });
              } else if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.altKey
              ) {
                event.preventDefault();
                commitEdit({ row: editing.pos.row + 1, col: editing.pos.col });
              } else if (event.key === "Tab") {
                event.preventDefault();
                commitEdit({
                  row: editing.pos.row,
                  col: editing.pos.col + (event.shiftKey ? -1 : 1),
                });
              }
            }}
            className="absolute z-30 resize-none rounded-sm border-2 border-[var(--grid-select-line)] bg-surface px-2 py-[5px] text-[12.5px] leading-[18px] text-fg shadow-pop outline-none"
            style={{
              top: HEADER_HEIGHT + editing.pos.row * ROW_H,
              left: gutter + offsets[editing.pos.col],
              width: Math.max(160, columnWidths[editing.pos.col]),
              minHeight: ROW_H,
              height: Math.min(
                160,
                Math.max(
                  ROW_H,
                  (editing.value.split("\n").length + 0) * 18 + 12,
                ),
              ),
            }}
          />
        )}
      </div>
    </div>
  );
}
