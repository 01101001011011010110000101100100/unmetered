import type { TableData } from "../core/types";
import { createYielder } from "../core/yield";
import { createZip } from "./zip";

const FORMAT_XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export const XLSX_MAX_ROWS = 1_048_576;
export const XLSX_MAX_COLUMNS = 16_384;
export const XLSX_MAX_CELL_CHARS = 32_767;

export class XlsxLimitError extends Error {
  override name = "XlsxLimitError";
}

export interface XlsxOptions {
  includeHeaders: boolean;
  /** Write canonical numbers (no leading zeros, ≤15 digits) as numeric cells. */
  detectNumbers: boolean;
  sheetName?: string;
  signal?: AbortSignal;
}

const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?$/;
// eslint-disable-next-line no-control-regex
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

export function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26))
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** XML text with OOXML _xHHHH_ escapes so control characters round-trip. */
export function xmlText(value: string): string {
  return value
    .replace(/_x[0-9A-Fa-f]{4}_/g, (match) => `_x005F_${match.slice(1)}`)
    .replace(
      INVALID_XML,
      (char) =>
        `_x${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`,
    )
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function isNumericCell(value: string): boolean {
  if (!NUMBER.test(value)) return false;
  return value.replace(/[-.]/g, "").replace(/^0+/, "").length <= 15;
}

export function sheetName(name: string | undefined): string {
  const cleaned = (name ?? "")
    .replace(/[[\]:*?/\\]/g, " ")
    .replace(/^'+|'+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 31)
    .trim();
  return cleaned || "Sheet1";
}

export function checkXlsxLimits(table: TableData, includeHeaders: boolean) {
  const rows = table.rows.length + (includeHeaders ? 1 : 0);
  if (rows > XLSX_MAX_ROWS)
    throw new XlsxLimitError(
      `Excel supports up to ${XLSX_MAX_ROWS.toLocaleString("en-US")} rows per sheet; this export has ${rows.toLocaleString("en-US")}. Export as CSV instead, or filter the rows first.`,
    );
  if (table.headers.length > XLSX_MAX_COLUMNS)
    throw new XlsxLimitError(
      `Excel supports up to ${XLSX_MAX_COLUMNS.toLocaleString("en-US")} columns; this export has ${table.headers.length.toLocaleString("en-US")}. Export as CSV instead.`,
    );
  const check = (row: string[], rowNumber: number) => {
    for (let c = 0; c < row.length; c++)
      if (row[c].length > XLSX_MAX_CELL_CHARS)
        throw new XlsxLimitError(
          `Cell ${columnName(c)}${rowNumber} has ${row[c].length.toLocaleString("en-US")} characters; Excel allows ${XLSX_MAX_CELL_CHARS.toLocaleString("en-US")}. Nothing was truncated. Export as CSV or JSON instead.`,
        );
  };
  if (includeHeaders) check(table.headers, 1);
  table.rows.forEach((row, index) =>
    check(row, index + (includeHeaders ? 2 : 1)),
  );
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL_NS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

async function* sheetXml(
  table: TableData,
  options: XlsxOptions,
): AsyncGenerator<string> {
  const yielder = createYielder(options.signal);
  const width = table.headers.length;
  const total = table.rows.length + (options.includeHeaders ? 1 : 0);
  const widths = table.headers.map((header, c) => {
    let max = options.includeHeaders ? header.length : 4;
    for (let r = 0; r < Math.min(200, table.rows.length); r++)
      max = Math.max(max, (table.rows[r][c] ?? "").length);
    return Math.min(60, Math.max(8, max + 2));
  });
  const lastCell = `${columnName(Math.max(0, width - 1))}${Math.max(1, total)}`;
  let head = `${XML_HEAD}<worksheet xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><dimension ref="A1:${lastCell}"/>`;
  if (options.includeHeaders && table.rows.length)
    head +=
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>';
  if (width)
    head += `<cols>${widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`;
  yield `${head}<sheetData>`;
  const letters = table.headers.map((_, c) => columnName(c));
  let rowNumber = 0;
  const row = (values: string[], header: boolean): string => {
    rowNumber++;
    let xml = `<row r="${rowNumber}">`;
    for (let c = 0; c < values.length; c++) {
      const value = values[c] ?? "";
      if (value === "") continue;
      const ref = `${letters[c]}${rowNumber}`;
      if (!header && options.detectNumbers && isNumericCell(value))
        xml += `<c r="${ref}"><v>${value}</v></c>`;
      else
        xml += `<c r="${ref}" t="inlineStr"${header ? ' s="1"' : ""}><is><t xml:space="preserve">${xmlText(value)}</t></is></c>`;
    }
    return `${xml}</row>`;
  };
  if (options.includeHeaders) yield row(table.headers, true);
  let buffer = "";
  for (let r = 0; r < table.rows.length; r++) {
    buffer += row(table.rows[r], false);
    if (buffer.length > 256 * 1024) {
      yield buffer;
      buffer = "";
      await yielder.tick();
    }
  }
  if (buffer) yield buffer;
  yield "</sheetData></worksheet>";
}

const STYLES = `${XML_HEAD}<styleSheet xmlns="${MAIN_NS}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** Builds a single-sheet .xlsx workbook. Text cells are never formulas. */
export async function toXlsx(
  table: TableData,
  options: Partial<XlsxOptions> = {},
): Promise<Blob> {
  const settings: XlsxOptions = {
    includeHeaders: true,
    detectNumbers: true,
    ...options,
  };
  checkXlsxLimits(table, settings.includeHeaders);
  const name = xmlText(sheetName(settings.sheetName)).replace(/"/g, "&quot;");
  const blob = await createZip(
    [
      {
        name: "[Content_Types].xml",
        chunks: [
          `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
        ],
      },
      {
        name: "_rels/.rels",
        chunks: [
          `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
        ],
      },
      {
        name: "xl/workbook.xml",
        chunks: [
          `${XML_HEAD}<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
        ],
      },
      {
        name: "xl/_rels/workbook.xml.rels",
        chunks: [
          `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL_NS}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL_NS}/styles" Target="styles.xml"/></Relationships>`,
        ],
      },
      { name: "xl/styles.xml", chunks: [STYLES] },
      { name: "xl/worksheets/sheet1.xml", chunks: sheetXml(table, settings) },
    ],
    { signal: settings.signal },
  );
  return new Blob([blob], { type: FORMAT_XLSX_MIME });
}
