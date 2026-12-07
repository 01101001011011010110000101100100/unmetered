import type { ExtractedTable } from "./extraction";

export function toCsv(table: ExtractedTable): string {
  return [table.headers, ...table.rows]
    .map((row) =>
      row
        .map((value) => {
          // Control characters can hide spreadsheet formula prefixes.
          // eslint-disable-next-line no-control-regex
          const safe = /^[\s\u0000-\u001f]*[=+\-@]/u.test(value)
            ? `'${value}`
            : value;
          return `"${safe.replace(/"/g, '""')}"`;
        })
        .join(","),
    )
    .join("\r\n");
}
