import type { ExtractedTable } from "./extraction";
import { toCsv } from "./csv";
export type ExportFormat = "csv" | "json" | "markdown";
export function serialize(table: ExtractedTable, format: ExportFormat): string {
  if (format === "csv") return toCsv(table);
  if (format === "json")
    return JSON.stringify(
      { headers: table.headers, rows: table.rows },
      null,
      2,
    );
  const escape = (value: string) =>
    value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\\/g, "\\\\")
      .replace(/\|/g, "\\|")
      .replace(/\r\n|\r|\n/g, "<br>");
  const row = (values: string[]) => `| ${values.map(escape).join(" | ")} |`;
  return [
    row(table.headers),
    row(table.headers.map(() => "---")),
    ...table.rows.map(row),
  ].join("\n");
}
