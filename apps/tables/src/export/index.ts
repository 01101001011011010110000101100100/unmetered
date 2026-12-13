import type { TableData } from "../core/types";
import {
  FORMAT_EXTENSIONS,
  FORMAT_MIME,
  serializeParts,
  type Delimiter,
  type ExportFormat,
  type JsonShape,
  type TextFormat,
} from "./serialize";
import { toXlsx } from "./xlsx";

export * from "./serialize";
export { protectFormula, isFormulaLike } from "./formula";
export { XlsxLimitError } from "./xlsx";

export interface ExportSettings {
  format: ExportFormat;
  includeHeaders: boolean;
  formulaProtection: boolean;
  delimiter: Delimiter;
  bom: boolean;
  jsonShape: JsonShape;
  detectNumbers: boolean;
}

export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  format: "csv",
  includeHeaders: true,
  formulaProtection: true,
  delimiter: ",",
  bom: true,
  jsonShape: "objects",
  detectNumbers: true,
};

export function parseExportSettings(value: unknown): ExportSettings {
  const input =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  const pick = <T>(key: string, allowed: readonly T[], fallback: T): T =>
    allowed.includes(input[key] as T) ? (input[key] as T) : fallback;
  const bool = (key: string, fallback: boolean) =>
    typeof input[key] === "boolean" ? (input[key] as boolean) : fallback;
  const d = DEFAULT_EXPORT_SETTINGS;
  return {
    format: pick(
      "format",
      ["csv", "tsv", "json", "markdown", "xlsx"] as const,
      d.format,
    ),
    includeHeaders: bool("includeHeaders", d.includeHeaders),
    formulaProtection: bool("formulaProtection", d.formulaProtection),
    delimiter: pick("delimiter", [",", ";", "\t", "|"] as const, d.delimiter),
    bom: bool("bom", d.bom),
    jsonShape: pick("jsonShape", ["objects", "arrays"] as const, d.jsonShape),
    detectNumbers: bool("detectNumbers", d.detectNumbers),
  };
}

/** Safe download file name with the format's extension. */
export function exportFileName(base: string, format: ExportFormat): string {
  const cleaned =
    base
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^\.+/, "")
      .slice(0, 120)
      .trim() || "table";
  const extension = FORMAT_EXTENSIONS[format];
  return cleaned.toLowerCase().endsWith(`.${extension}`)
    ? cleaned
    : `${cleaned}.${extension}`;
}

export async function exportText(
  table: TableData,
  format: TextFormat,
  settings: ExportSettings,
  signal?: AbortSignal,
): Promise<string> {
  return (await serializeParts(table, format, { ...settings, signal })).join(
    "",
  );
}

export async function exportBlob(
  table: TableData,
  settings: ExportSettings,
  options: { signal?: AbortSignal; sheetName?: string } = {},
): Promise<Blob> {
  const { format } = settings;
  if (format === "xlsx")
    return toXlsx(table, {
      includeHeaders: settings.includeHeaders,
      detectNumbers: settings.detectNumbers,
      sheetName: options.sheetName,
      signal: options.signal,
    });
  const parts = await serializeParts(table, format, {
    ...settings,
    signal: options.signal,
  });
  const withBom =
    settings.bom && (format === "csv" || format === "tsv")
      ? ["﻿", ...parts]
      : parts;
  return new Blob(withBom, { type: FORMAT_MIME[format] });
}

/** Starts a download from an extension page without the downloads permission. */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
