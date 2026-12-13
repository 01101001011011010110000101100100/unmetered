import type { TableData } from "../core/types";
import { protectFormula } from "./formula";
import { createYielder } from "../core/yield";

export type ExportFormat = "csv" | "tsv" | "json" | "markdown" | "xlsx";
export type TextFormat = Exclude<ExportFormat, "xlsx">;
export type JsonShape = "objects" | "arrays";
export type Delimiter = "," | ";" | "\t" | "|";

export interface SerializeOptions {
  includeHeaders: boolean;
  /** Spreadsheet formula protection for CSV/TSV (and clipboard). */
  formulaProtection: boolean;
  delimiter: Delimiter;
  jsonShape: JsonShape;
  signal?: AbortSignal;
}

export const DEFAULT_SERIALIZE: SerializeOptions = {
  includeHeaders: true,
  formulaProtection: true,
  delimiter: ",",
  jsonShape: "objects",
};

export const FORMAT_LABELS: Record<ExportFormat, string> = {
  csv: "CSV",
  tsv: "TSV",
  json: "JSON",
  markdown: "Markdown",
  xlsx: "Excel (.xlsx)",
};

export const FORMAT_EXTENSIONS: Record<ExportFormat, string> = {
  csv: "csv",
  tsv: "tsv",
  json: "json",
  markdown: "md",
  xlsx: "xlsx",
};

export const FORMAT_MIME: Record<ExportFormat, string> = {
  csv: "text/csv;charset=utf-8",
  tsv: "text/tab-separated-values;charset=utf-8",
  json: "application/json;charset=utf-8",
  markdown: "text/markdown;charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/** RFC 4180 style field: quoted only when needed. */
export function delimitedField(
  value: string,
  delimiter: string,
  protect: boolean,
): string {
  const text = protect ? protectFormula(value) : value;
  if (
    text.includes(delimiter) ||
    text.includes('"') ||
    text.includes("\n") ||
    text.includes("\r") ||
    /^\s|\s$/.test(text)
  )
    return `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** Unique, non-empty object keys for duplicate or blank headers. */
export function uniqueHeaders(headers: string[]): string[] {
  const used = new Map<string, number>();
  const taken = new Set<string>();
  return headers.map((header, index) => {
    const base = header.trim() || `Column ${index + 1}`;
    let name = base;
    let count = used.get(base) ?? 1;
    while (taken.has(name)) name = `${base} (${++count})`;
    used.set(base, count);
    taken.add(name);
    return name;
  });
}

function markdownCell(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/\r\n|\r|\n/g, "<br>");
}

/**
 * Serializes text formats in parts so large tables do not need one giant
 * intermediate string; the parts can be passed directly to a Blob.
 */
export async function serializeParts(
  table: TableData,
  format: TextFormat,
  options: Partial<SerializeOptions> = {},
): Promise<string[]> {
  const settings = { ...DEFAULT_SERIALIZE, ...options };
  const yielder = createYielder(settings.signal);
  const parts: string[] = [];
  const { headers, rows } = table;
  if (format === "csv" || format === "tsv") {
    const delimiter = format === "tsv" ? "\t" : settings.delimiter;
    const line = (row: string[]) =>
      row
        .map((value) =>
          delimitedField(value, delimiter, settings.formulaProtection),
        )
        .join(delimiter);
    const lines: string[] = [];
    if (settings.includeHeaders) lines.push(line(headers));
    for (let i = 0; i < rows.length; i++) {
      lines.push(line(rows[i]));
      if (lines.length >= 2000) {
        parts.push(lines.join("\r\n") + "\r\n");
        lines.length = 0;
        await yielder.tick();
      }
    }
    if (lines.length) parts.push(lines.join("\r\n") + "\r\n");
    return parts;
  }
  if (format === "json") {
    const keys = uniqueHeaders(headers);
    const objects = settings.jsonShape === "objects";
    if (!objects) {
      parts.push(
        `{\n  "headers": ${JSON.stringify(settings.includeHeaders ? headers : [])},\n  "rows": [`,
      );
    } else parts.push("[");
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      let item: string;
      if (objects) {
        const record: Record<string, string> = {};
        for (let c = 0; c < keys.length; c++) record[keys[c]] = row[c] ?? "";
        item = JSON.stringify(record);
      } else item = JSON.stringify(row);
      parts.push(`${i ? "," : ""}\n  ${objects ? "" : "  "}${item}`);
      if ((i & 1023) === 0) await yielder.tick();
    }
    parts.push(objects ? "\n]\n" : "\n  ]\n}\n");
    return parts;
  }
  const line = (values: string[]) =>
    `| ${values.map(markdownCell).join(" | ")} |`;
  const columnCount = Math.max(1, headers.length);
  const head = settings.includeHeaders
    ? headers
    : Array.from({ length: columnCount }, () => "");
  parts.push(line(head) + "\n");
  parts.push(line(Array.from({ length: columnCount }, () => "---")) + "\n");
  for (let i = 0; i < rows.length; i++) {
    parts.push(line(rows[i]) + "\n");
    if ((i & 1023) === 0) await yielder.tick();
  }
  return parts;
}

export async function serialize(
  table: TableData,
  format: TextFormat,
  options: Partial<SerializeOptions> = {},
): Promise<string> {
  return (await serializeParts(table, format, options)).join("");
}

/** Clipboard text for spreadsheets: TSV with formula protection by default. */
export function toClipboardTsv(
  rows: string[][],
  formulaProtection = true,
): string {
  return rows
    .map((row) =>
      row
        .map((value) => delimitedField(value, "\t", formulaProtection))
        .join("\t"),
    )
    .join("\r\n");
}
