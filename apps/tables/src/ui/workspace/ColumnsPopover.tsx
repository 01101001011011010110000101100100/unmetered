import {
  Button,
  Checkbox,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tip,
} from "@unmetered/ui";
import {
  ArrowDown,
  ArrowUp,
  Columns3,
  Eye,
  EyeOff,
  Trash2,
} from "lucide-react";
import type { Column } from "../../data/dataset";

export function ColumnsPopover({
  columns,
  onHidden,
  onMove,
  onRemove,
}: {
  columns: Column[];
  onHidden: (keys: number[], hidden: boolean) => void;
  onMove: (key: number, toIndex: number) => void;
  onRemove: (key: number) => void;
}) {
  const hiddenCount = columns.filter((column) => column.hidden).length;
  return (
    <Popover>
      <Tip label="Show, hide, reorder or remove columns">
        <PopoverTrigger asChild>
          <Button size="sm" variant="ghost">
            <Columns3 aria-hidden="true" />
            Columns
            {hiddenCount > 0 && (
              <span className="text-subtle">· {hiddenCount} hidden</span>
            )}
          </Button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent align="start" className="w-[300px] p-0">
        <div className="flex items-center justify-between border-b border-line px-3 py-2">
          <span className="text-[12.5px] font-semibold">Columns</span>
          <div className="flex gap-1">
            <Button
              size="xs"
              variant="ghost"
              disabled={!hiddenCount}
              onClick={() =>
                onHidden(
                  columns.map((column) => column.key),
                  false,
                )
              }
            >
              <Eye aria-hidden="true" /> Show all
            </Button>
          </div>
        </div>
        <ul className="max-h-[340px] overflow-y-auto p-1" aria-label="Columns">
          {columns.map((column, index) => (
            <li
              key={column.key}
              className="group flex items-center gap-2 rounded-md px-2 py-1 hover:bg-hover"
            >
              <Checkbox
                aria-label={`Show ${column.name || "untitled column"}`}
                checked={!column.hidden}
                disabled={!column.hidden && columns.length - hiddenCount <= 1}
                onCheckedChange={(checked) =>
                  onHidden([column.key], checked !== true)
                }
              />
              <span
                className={`min-w-0 flex-1 truncate text-[12.5px] ${column.hidden ? "text-subtle" : ""}`}
              >
                {column.name || "(untitled)"}
              </span>
              {column.hidden && (
                <EyeOff className="size-3.5 text-subtle" aria-hidden="true" />
              )}
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={`Move ${column.name} up`}
                disabled={index === 0}
                onClick={() => onMove(column.key, index - 1)}
              >
                <ArrowUp />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={`Move ${column.name} down`}
                disabled={index === columns.length - 1}
                onClick={() => onMove(column.key, index + 1)}
              >
                <ArrowDown />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={`Remove ${column.name}`}
                disabled={columns.length <= 1}
                className="hover:text-danger"
                onClick={() => onRemove(column.key)}
              >
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
        <p className="border-t border-line px-3 py-2 text-[11.5px] text-muted">
          Hidden columns are left out of exports. Removing a column can be
          undone.
        </p>
      </PopoverContent>
    </Popover>
  );
}
