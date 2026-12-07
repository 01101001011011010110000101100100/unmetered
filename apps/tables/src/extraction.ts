export interface ExtractedTable {
  id: string;
  caption: string;
  headers: string[];
  rows: string[][];
  rowCount: number;
  columnCount: number;
}

/** IDs remain stable while the document's table order is unchanged. */
export function detectTables(document: Document): HTMLTableElement[] {
  return Array.from(document.querySelectorAll("table")).filter(visible);
}

function visible(element: Element): boolean {
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (node.hasAttribute("hidden")) return false;
    const style = node.ownerDocument.defaultView?.getComputedStyle?.(node);
    if (
      style?.display === "none" ||
      style?.visibility === "hidden" ||
      style?.visibility === "collapse"
    )
      return false;
  }
  return true;
}

function cellText(cell: Element): string {
  const parts: string[] = [];
  function visit(node: Node): void {
    if (node.nodeType === 3) {
      parts.push(node.nodeValue ?? "");
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    if (
      element !== cell &&
      (element.tagName === "TABLE" ||
        /^(SCRIPT|STYLE|TEMPLATE)$/.test(element.tagName) ||
        !visible(element))
    )
      return;
    if (element.tagName === "BR") {
      parts.push("\n");
      return;
    }
    const block =
      element !== cell &&
      /^(DIV|P|LI|SECTION|ARTICLE|H[1-6])$/.test(element.tagName);
    if (block && parts.length && !parts[parts.length - 1].endsWith("\n"))
      parts.push("\n");
    for (const child of Array.from(element.childNodes)) visit(child);
    if (block) parts.push("\n");
  }
  visit(cell);
  return parts
    .join("")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ *\n */g, "\n")
    .trim();
}

/** Span values are repeated in every covered grid position. */
export async function extractTable(
  table: HTMLTableElement,
  options: { signal?: AbortSignal; onProgress?: (rows: number) => void } = {},
): Promise<ExtractedTable> {
  const all = Array.from(table.ownerDocument.querySelectorAll("table"));
  const index = all.indexOf(table);
  if (index < 0) throw new Error("Table must be attached to its document");
  const allRows = Array.from(table.querySelectorAll("tr")).filter(
    (row) => row.closest("table") === table,
  );
  const sourceRows = [
    ...allRows.filter((row) => row.parentElement?.tagName === "THEAD"),
    ...allRows.filter(
      (row) => !["THEAD", "TFOOT"].includes(row.parentElement?.tagName ?? ""),
    ),
    ...allRows.filter((row) => row.parentElement?.tagName === "TFOOT"),
  ];
  let operations = 0;
  const checkpoint = async () => {
    options.signal?.throwIfAborted();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    options.signal?.throwIfAborted();
  };
  const maxCells = 5000000;
  const grid: string[][] = [];
  let headerRows = 0;
  let visibleRowsSeen = 0;
  for (let r = 0; r < sourceRows.length; r++) {
    options.signal?.throwIfAborted();
    const row = sourceRows[r];
    grid[r] ??= [];
    const rowVisible = visible(row);
    const cells = Array.from(row.children).filter(
      (cell): cell is HTMLTableCellElement =>
        (cell.tagName === "TH" || cell.tagName === "TD") && visible(cell),
    );
    if (
      rowVisible &&
      visibleRowsSeen === headerRows &&
      cells.length > 0 &&
      (row.parentElement?.tagName === "THEAD" ||
        cells.every(
          (cell) =>
            cell.tagName === "TH" && cell.getAttribute("scope") !== "row",
        ))
    )
      headerRows++;
    if (rowVisible) visibleRowsSeen++;
    let col = 0;
    for (const cell of cells) {
      while (grid[r][col] !== undefined) col++;
      const value = cellText(cell);
      const group = row.parentElement;
      const rowAttribute = cell.getAttribute("rowspan");
      const rawRowSpan =
        rowAttribute !== null && /^\s*\d+/.test(rowAttribute)
          ? parseInt(rowAttribute, 10)
          : 1;
      const rowSpan =
        Number.isInteger(rawRowSpan) && rawRowSpan >= 0
          ? Math.min(rawRowSpan, 65534)
          : 1;
      const rawColSpan = Number(cell.getAttribute("colspan") ?? 1);
      const colSpan =
        Number.isInteger(rawColSpan) && rawColSpan > 0
          ? Math.min(rawColSpan, 1000)
          : 1;
      let span = rowSpan === 0 ? 1 : rowSpan;
      if (rowSpan === 0)
        while (
          r + span < sourceRows.length &&
          sourceRows[r + span].parentElement === group
        )
          span++;
      for (
        let y = r;
        y < Math.min(sourceRows.length, r + span) &&
        sourceRows[y].parentElement === group;
        y++
      ) {
        grid[y] ??= [];
        for (let x = col; x < col + colSpan; x++) {
          if (++operations > maxCells)
            throw new Error("Table exceeds the 5,000,000 cell safety limit");
          if (operations % 4096 === 0) await checkpoint();
          if (grid[y][x] === undefined) grid[y][x] = value;
        }
      }
      col += colSpan;
    }
    if ((r + 1) % 100 === 0) {
      options.onProgress?.(r + 1);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  options.signal?.throwIfAborted();
  const visibleGrid = grid.filter((_, i) => visible(sourceRows[i]));
  const width = visibleGrid.reduce((max, row) => Math.max(max, row.length), 0);
  if (visibleGrid.length * width > maxCells)
    throw new Error("Table exceeds the 5,000,000 cell safety limit");
  const normalized: string[][] = [];
  for (const row of visibleGrid) {
    const output: string[] = [];
    for (let i = 0; i < width; i++) {
      output.push(row[i] ?? "");
      if (++operations % 4096 === 0) await checkpoint();
    }
    normalized.push(output);
  }
  const headers = Array.from(
    { length: width },
    (_, i) =>
      normalized
        .slice(0, headerRows)
        .map((row) => row[i])
        .filter(Boolean)
        .join(" / ") || `Column ${i + 1}`,
  );
  const rows = normalized.slice(headerRows);
  return {
    id: `table-${index + 1}`,
    caption: (() => {
      const caption = Array.from(table.children).find(
        (child) => child.tagName === "CAPTION",
      );
      return caption && visible(caption) ? cellText(caption) : "";
    })(),
    headers,
    rows,
    rowCount: rows.length,
    columnCount: width,
  };
}
