import {
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  Input,
  Label,
  Segmented,
} from "@unmetered/ui";
import { useEffect, useId, useState } from "react";
import type { Column } from "../../data/dataset";

function ColumnChecklist({
  columns,
  value,
  onChange,
  label,
}: {
  columns: Column[];
  value: Set<number>;
  onChange: (next: Set<number>) => void;
  label: string;
}) {
  const id = useId();
  const all =
    columns.length > 0 && columns.every((column) => value.has(column.key));
  return (
    <fieldset className="space-y-1.5">
      <div className="flex items-center justify-between">
        <legend className="text-[12px] font-medium text-muted">{label}</legend>
        <Button
          size="xs"
          variant="ghost"
          onClick={() =>
            onChange(
              all ? new Set() : new Set(columns.map((column) => column.key)),
            )
          }
        >
          {all ? "Select none" : "Select all"}
        </Button>
      </div>
      <div className="max-h-48 space-y-0.5 overflow-y-auto rounded-md border border-line bg-panel p-1">
        {columns.map((column) => (
          <label
            key={column.key}
            htmlFor={`${id}-${column.key}`}
            className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-[12.5px] hover:bg-hover"
          >
            <Checkbox
              id={`${id}-${column.key}`}
              checked={value.has(column.key)}
              onCheckedChange={(checked) => {
                const next = new Set(value);
                if (checked === true) next.add(column.key);
                else next.delete(column.key);
                onChange(next);
              }}
            />
            <span className="truncate">{column.name || "(untitled)"}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function DedupeDialog({
  open,
  onOpenChange,
  columns,
  onApply,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  columns: Column[];
  onApply: (keys: number[]) => void;
}) {
  const [keys, setKeys] = useState<Set<number>>(new Set());
  useEffect(() => {
    if (open) setKeys(new Set(columns.map((column) => column.key)));
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Remove duplicate rows"
        description="Rows with identical values in the chosen columns are removed. The first occurrence is kept."
      >
        <DialogBody>
          <ColumnChecklist
            label="Compare these columns"
            columns={columns}
            value={keys}
            onChange={setKeys}
          />
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button size="sm">Cancel</Button>
          </DialogClose>
          <Button
            size="sm"
            variant="primary"
            disabled={!keys.size}
            onClick={() => {
              onApply(
                columns
                  .filter((column) => keys.has(column.key))
                  .map((column) => column.key),
              );
              onOpenChange(false);
            }}
          >
            Remove duplicates
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export interface FindReplaceRequest {
  find: string;
  replace: string;
  matchCase: boolean;
  wholeCell: boolean;
  keys: number[];
  scope: "all" | "view";
}

export function FindReplaceDialog({
  open,
  onOpenChange,
  columns,
  filtered,
  onApply,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  columns: Column[];
  filtered: boolean;
  onApply: (request: FindReplaceRequest) => number;
}) {
  const id = useId();
  const [find, setFind] = useState("");
  const [replace, setReplace] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [wholeCell, setWholeCell] = useState(false);
  const [scope, setScope] = useState<"all" | "view">("all");
  const [keys, setKeys] = useState<Set<number>>(new Set());
  const [result, setResult] = useState<string | null>(null);
  // Initialize when the dialog opens; applying a replacement changes the
  // dataset (and the columns array) but must keep the result message.
  useEffect(() => {
    if (!open) return;
    setKeys(new Set(columns.map((column) => column.key)));
    setResult(null);
    setScope(filtered ? "view" : "all");
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Find and replace"
        description="Plain text matching. Replacements can be undone."
      >
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (!find || !keys.size) return;
            const changed = onApply({
              find,
              replace,
              matchCase,
              wholeCell,
              scope,
              keys: columns
                .filter((column) => keys.has(column.key))
                .map((column) => column.key),
            });
            setResult(
              changed
                ? `Replaced in ${changed.toLocaleString()} ${changed === 1 ? "cell" : "cells"}.`
                : "No matches found.",
            );
          }}
        >
          <DialogBody className="space-y-3">
            <div className="grid grid-cols-[72px_1fr] items-center gap-x-3 gap-y-2">
              <Label htmlFor={`${id}-find`}>Find</Label>
              <Input
                id={`${id}-find`}
                autoFocus
                value={find}
                onChange={(event) => setFind(event.target.value)}
              />
              <Label htmlFor={`${id}-replace`}>Replace</Label>
              <Input
                id={`${id}-replace`}
                value={replace}
                onChange={(event) => setReplace(event.target.value)}
              />
            </div>
            <div className="flex flex-wrap gap-4 text-[12.5px]">
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={matchCase}
                  onCheckedChange={(value) => setMatchCase(value === true)}
                />
                Match case
              </label>
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={wholeCell}
                  onCheckedChange={(value) => setWholeCell(value === true)}
                />
                Entire cell only
              </label>
            </div>
            {filtered && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-[12px] font-medium text-muted">Rows</span>
                <Segmented
                  label="Rows to search"
                  value={scope}
                  onValueChange={setScope}
                  options={[
                    { value: "view", label: "Filtered rows" },
                    { value: "all", label: "All rows" },
                  ]}
                />
              </div>
            )}
            <ColumnChecklist
              label="In columns"
              columns={columns}
              value={keys}
              onChange={setKeys}
            />
            <p
              role="status"
              aria-live="polite"
              className="min-h-4 text-[12.5px] text-muted"
            >
              {result}
            </p>
          </DialogBody>
          <DialogFooter>
            <DialogClose asChild>
              <Button size="sm" type="button">
                Close
              </Button>
            </DialogClose>
            <Button
              size="sm"
              variant="primary"
              type="submit"
              disabled={!find || !keys.size}
            >
              Replace all
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
