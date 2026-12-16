import {
  Button,
  Checkbox,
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
  Input,
  Label,
  Segmented,
  Select,
  Spinner,
  Switch,
  recordSuccessfulUse,
  useToast,
} from "@unmetered/ui";
import {
  ChevronDown,
  ClipboardCopy,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  SlidersHorizontal,
} from "lucide-react";
import { useId, useRef, useState } from "react";
import type { TableData } from "../../core/types";
import {
  FORMAT_LABELS,
  downloadBlob,
  exportBlob,
  exportFileName,
  exportText,
  toClipboardTsv,
  type ExportFormat,
  type ExportSettings,
  type TextFormat,
} from "../../export";
import { errorMessage, plural } from "../lib/format";
import { useExportSettings } from "../lib/hooks";

export type ExportScope = "view" | "all" | "selected";

export interface ExportColumn {
  key: number;
  name: string;
  hidden: boolean;
}

export interface ExportSource {
  /** Default file name (without extension). */
  name: string;
  counts: { view: number; all: number; selected: number };
  /** True when search or filters restrict the view. */
  filtered: boolean;
  columns: ExportColumn[];
  /** Builds the exact table to export. `keys` are column keys in order. */
  getTable(scope: ExportScope, keys: number[]): TableData;
}

const DOWNLOADS: { format: ExportFormat; icon: typeof FileText }[] = [
  { format: "csv", icon: FileText },
  { format: "xlsx", icon: FileSpreadsheet },
  { format: "tsv", icon: FileText },
  { format: "json", icon: FileJson },
  { format: "markdown", icon: FileText },
];

export async function copyTable(
  table: TableData,
  format: TextFormat,
  settings: ExportSettings,
): Promise<void> {
  const text =
    format === "tsv"
      ? toClipboardTsv(
          settings.includeHeaders ? [table.headers, ...table.rows] : table.rows,
          settings.formulaProtection,
        )
      : await exportText(table, format, settings);
  await navigator.clipboard.writeText(text);
}

function defaultScope(source: ExportSource): ExportScope {
  if (source.counts.selected > 0) return "selected";
  return "view";
}

export function ExportMenu({
  source,
  disabled,
  size = "md",
}: {
  source: ExportSource | null;
  disabled?: boolean;
  size?: "sm" | "md";
}) {
  const [settings, setSettings] = useExportSettings();
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState(false);
  const toast = useToast();
  const trigger = useRef<HTMLButtonElement>(null);

  const visibleKeys = (s: ExportSource) =>
    s.columns.filter((column) => !column.hidden).map((column) => column.key);

  const run = async (
    format: ExportFormat,
    mode: "download" | "copy",
    options: {
      settings?: ExportSettings;
      scope?: ExportScope;
      keys?: number[];
      fileName?: string;
    } = {},
  ) => {
    if (!source) return;
    const current = options.settings ?? settings;
    const scope = options.scope ?? defaultScope(source);
    const keys = options.keys ?? visibleKeys(source);
    setBusy(true);
    try {
      const table = source.getTable(scope, keys);
      const rows = plural(table.rows.length, "row");
      if (mode === "copy") {
        if (format === "xlsx") return;
        await copyTable(table, format, current);
        void recordSuccessfulUse();
        toast({
          tone: "success",
          title: `Copied ${rows} as ${FORMAT_LABELS[format]}`,
          description:
            current.formulaProtection && (format === "tsv" || format === "csv")
              ? "Formula protection is on."
              : undefined,
        });
      } else {
        const blob = await exportBlob(
          table,
          { ...current, format },
          { sheetName: source.name },
        );
        const name = exportFileName(options.fileName ?? source.name, format);
        downloadBlob(blob, name);
        void recordSuccessfulUse();
        toast({
          tone: "success",
          title: `Downloading ${name}`,
          description: `${rows} · ${FORMAT_LABELS[format]}`,
        });
      }
    } catch (error) {
      toast({
        tone: "error",
        title: mode === "copy" ? "Copy failed" : "Export failed",
        description: errorMessage(
          error,
          mode === "copy"
            ? "The clipboard is not available. Try again."
            : "Try a different format.",
        ),
      });
    } finally {
      setBusy(false);
    }
  };

  const scopeLabel = source
    ? source.counts.selected > 0
      ? `${plural(source.counts.selected, "selected row")}`
      : source.filtered
        ? `${plural(source.counts.view, "filtered row")}`
        : plural(source.counts.all, "row")
    : "";

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={disabled || !source || busy}>
          <Button
            ref={trigger}
            variant="primary"
            size={size === "sm" ? "sm" : "md"}
            aria-label="Export"
          >
            {busy ? (
              <Spinner className="text-[var(--on-accent)]" label="Exporting" />
            ) : (
              <Download aria-hidden="true" />
            )}
            Export
            <ChevronDown aria-hidden="true" className="-mr-0.5 opacity-70" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel>Download · {scopeLabel}</DropdownMenuLabel>
          {DOWNLOADS.map(({ format, icon: Icon }) => (
            <DropdownMenuItem
              key={format}
              onSelect={() => void run(format, "download")}
            >
              <Icon aria-hidden="true" />
              {FORMAT_LABELS[format]}
              {format === settings.format && (
                <span className="ml-auto text-[11px] text-subtle">Default</span>
              )}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Copy to clipboard</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => void run("tsv", "copy")}>
            <ClipboardCopy aria-hidden="true" />
            For spreadsheets
            <span className="ml-auto text-[11px] text-subtle">TSV</span>
          </DropdownMenuItem>
          {(["csv", "json", "markdown"] as const).map((format) => (
            <DropdownMenuItem
              key={format}
              onSelect={() => void run(format, "copy")}
            >
              <ClipboardCopy aria-hidden="true" />
              As {FORMAT_LABELS[format]}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setDialog(true)}>
            <SlidersHorizontal aria-hidden="true" />
            Export options…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {source && (
        <ExportDialog
          open={dialog}
          onOpenChange={setDialog}
          source={source}
          settings={settings}
          onSettings={setSettings}
          busy={busy}
          onRun={(format, mode, options) =>
            run(format, mode, options).then(() => setDialog(false))
          }
        />
      )}
    </>
  );
}

function ExportDialog({
  open,
  onOpenChange,
  source,
  settings,
  onSettings,
  busy,
  onRun,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  source: ExportSource;
  settings: ExportSettings;
  onSettings: (settings: ExportSettings) => void;
  busy: boolean;
  onRun: (
    format: ExportFormat,
    mode: "download" | "copy",
    options: {
      settings: ExportSettings;
      scope: ExportScope;
      keys: number[];
      fileName: string;
    },
  ) => Promise<void>;
}) {
  const id = useId();
  const [fileName, setFileName] = useState(source.name);
  const [scope, setScope] = useState<ExportScope>(defaultScope(source));
  const [keys, setKeys] = useState<Set<number>>(
    () =>
      new Set(
        source.columns
          .filter((column) => !column.hidden)
          .map((column) => column.key),
      ),
  );
  const [lastSource, setLastSource] = useState(source);
  if (lastSource !== source && !open) {
    // Reset choices for a different table when the dialog is closed.
    setLastSource(source);
    setFileName(source.name);
    setScope(defaultScope(source));
    setKeys(
      new Set(
        source.columns
          .filter((column) => !column.hidden)
          .map((column) => column.key),
      ),
    );
  }
  const update = (patch: Partial<ExportSettings>) =>
    onSettings({ ...settings, ...patch });
  const format = settings.format;
  const ordered = source.columns
    .filter((column) => keys.has(column.key))
    .map((column) => column.key);
  const scopes: { value: ExportScope; label: string; count: number }[] = [
    {
      value: "view",
      label: source.filtered ? "Filtered" : "All rows",
      count: source.counts.view,
    },
    ...(source.filtered
      ? [{ value: "all" as const, label: "All", count: source.counts.all }]
      : []),
    ...(source.counts.selected
      ? [
          {
            value: "selected" as const,
            label: "Selected",
            count: source.counts.selected,
          },
        ]
      : []),
  ];
  const count =
    scopes.find((item) => item.value === scope)?.count ?? source.counts.view;
  const textual = format !== "xlsx";
  const delimited = format === "csv" || format === "tsv";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Export options"
        description="Exports are generated on this device. Nothing is uploaded."
        className="w-[min(520px,calc(100vw-24px))]"
      >
        <DialogBody className="space-y-4">
          <div className="grid grid-cols-[1fr_auto] items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-name`}>File name</Label>
              <Input
                id={`${id}-name`}
                value={fileName}
                onChange={(event) => setFileName(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-format`}>Format</Label>
              <Select
                id={`${id}-format`}
                value={format}
                onChange={(event) =>
                  update({ format: event.target.value as ExportFormat })
                }
                className="w-40"
              >
                {(Object.keys(FORMAT_LABELS) as ExportFormat[]).map((value) => (
                  <option key={value} value={value}>
                    {FORMAT_LABELS[value]}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="text-[12.5px] font-medium">Rows</p>
            <Segmented
              label="Rows to export"
              value={scope}
              onValueChange={setScope}
              options={scopes.map((item) => ({
                value: item.value,
                label: (
                  <>
                    {item.label}
                    <span className="tabular text-subtle">
                      {item.count.toLocaleString()}
                    </span>
                  </>
                ),
              }))}
            />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <p className="text-[12.5px] font-medium">
                Columns{" "}
                <span className="text-subtle">
                  · {ordered.length} of {source.columns.length}
                </span>
              </p>
              <div className="flex gap-1">
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() =>
                    setKeys(new Set(source.columns.map((c) => c.key)))
                  }
                >
                  All
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => setKeys(new Set())}
                >
                  None
                </Button>
              </div>
            </div>
            <div className="max-h-32 overflow-y-auto rounded-md border border-line p-1">
              {source.columns.map((column) => (
                <label
                  key={column.key}
                  className="flex h-7 items-center gap-2 rounded px-1.5 text-[12.5px] hover:bg-hover"
                >
                  <Checkbox
                    checked={keys.has(column.key)}
                    onCheckedChange={(checked) => {
                      const next = new Set(keys);
                      if (checked) next.add(column.key);
                      else next.delete(column.key);
                      setKeys(next);
                    }}
                  />
                  <span className="truncate" dir="auto">
                    {column.name}
                  </span>
                  {column.hidden && (
                    <span className="ml-auto text-[11px] text-subtle">
                      Hidden
                    </span>
                  )}
                </label>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-2.5">
            <Toggle
              label="Include header row"
              checked={settings.includeHeaders}
              onChange={(v) => update({ includeHeaders: v })}
            />
            {delimited && (
              <Toggle
                label="Formula protection"
                hint="Prefix cells starting with = + - @ so spreadsheets show them as text"
                checked={settings.formulaProtection}
                onChange={(v) => update({ formulaProtection: v })}
              />
            )}
            {delimited && (
              <Toggle
                label="UTF-8 BOM (Excel)"
                checked={settings.bom}
                onChange={(v) => update({ bom: v })}
              />
            )}
            {format === "xlsx" && (
              <Toggle
                label="Store numbers as numbers"
                hint="Plain numbers without leading zeros become numeric cells"
                checked={settings.detectNumbers}
                onChange={(v) => update({ detectNumbers: v })}
              />
            )}
            {format === "csv" && (
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor={`${id}-delimiter`}>Delimiter</Label>
                <Select
                  id={`${id}-delimiter`}
                  value={settings.delimiter}
                  onChange={(event) =>
                    update({
                      delimiter: event.target
                        .value as ExportSettings["delimiter"],
                    })
                  }
                  className="w-32"
                >
                  <option value=",">Comma ,</option>
                  <option value=";">Semicolon ;</option>
                  <option value={"\t"}>Tab</option>
                  <option value="|">Pipe |</option>
                </Select>
              </div>
            )}
            {format === "json" && (
              <div className="col-span-2 flex items-center justify-between gap-2">
                <Label htmlFor={`${id}-json`}>JSON shape</Label>
                <Select
                  id={`${id}-json`}
                  value={settings.jsonShape}
                  onChange={(event) =>
                    update({
                      jsonShape: event.target
                        .value as ExportSettings["jsonShape"],
                    })
                  }
                  className="w-64"
                >
                  <option value="objects">
                    Array of objects (unique keys)
                  </option>
                  <option value="arrays">Headers + rows arrays</option>
                </Select>
              </div>
            )}
          </div>
          {format === "xlsx" && (
            <p className="text-[12px] text-muted">
              Excel cells are written as text or plain numbers, never as
              formulas. Excel limits: 1,048,576 rows and 32,767 characters per
              cell; larger exports are refused, never truncated.
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <span className="mr-auto text-[12px] text-muted tabular">
            {plural(count, "row")} · {plural(ordered.length, "column")}
          </span>
          <DialogClose asChild>
            <Button size="sm" variant="ghost">
              Cancel
            </Button>
          </DialogClose>
          {textual && (
            <Button
              size="sm"
              disabled={busy || !ordered.length}
              onClick={() =>
                void onRun(
                  format === "csv" && !settings.formulaProtection
                    ? "csv"
                    : format,
                  "copy",
                  {
                    settings,
                    scope,
                    keys: ordered,
                    fileName,
                  },
                )
              }
            >
              <ClipboardCopy aria-hidden="true" /> Copy
            </Button>
          )}
          <Button
            size="sm"
            variant="primary"
            disabled={busy || !ordered.length}
            onClick={() =>
              void onRun(format, "download", {
                settings,
                scope,
                keys: ordered,
                fileName,
              })
            }
          >
            {busy ? (
              <Spinner className="text-[var(--on-accent)]" />
            ) : (
              <Download aria-hidden="true" />
            )}{" "}
            Download
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-3" title={hint}>
      <label htmlFor={id} className="text-[12.5px]">
        {label}
      </label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
