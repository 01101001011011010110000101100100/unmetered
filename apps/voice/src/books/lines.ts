/** Makes flowing text of the lines on the pages of a PDF. */
import { endsSentence, joinLines, type Section } from "./text";

export interface Line {
  text: string;
  /** Counted from 0. */
  page: number;
  left: number;
  right: number;
  /** The higher, the further up on the page. */
  y: number;
  size: number;
}

/** Where a chapter starts. */
export interface Mark {
  title: string;
  page: number;
  y: number;
}

/** One section per chapter, or per page if the chapters are not known. */
export function sectionsOf(lines: Line[], marks: Mark[]): Section[] {
  const kept = withoutMargins(lines);
  if (marks.length < 2) {
    const pages = Map.groupBy(kept, (line) => line.page);
    return [...pages].map(([page, lines]) => ({
      title: `Page ${page + 1}`,
      text: paragraphs(lines),
    }));
  }
  const ordered = [...marks].sort((a, b) => a.page - b.page || b.y - a.y);
  const groups = [
    { title: "Start", lines: [] as Line[] },
    ...ordered.map(({ title }) => ({ title, lines: [] as Line[] })),
  ];
  for (const line of kept) {
    const before = (m: Mark) =>
      m.page < line.page || (m.page === line.page && line.y <= m.y);
    groups[ordered.findLastIndex(before) + 1]?.lines.push(line);
  }
  return groups
    .filter(({ lines }) => lines.length)
    .map(({ title, lines }) => ({ title, text: paragraphs(lines) }));
}

const PAGE_NUMBER =
  /^[\s\-–—|]*(?:page\s*)?(?:\d{1,4}|[ivxl]{1,7})(?:\s*(?:of|\/)\s*\d{1,4})?[\s\-–—|]*$/i;

/** Leaves out page numbers, and titles that are repeated on each page. */
function withoutMargins(lines: Line[]): Line[] {
  const outer = new Set<Line>();
  for (const page of Map.groupBy(lines, (line) => line.page).values()) {
    const sorted = [...page].sort((a, b) => b.y - a.y);
    for (const line of [sorted[0], sorted.at(-1)]) if (line) outer.add(line);
  }
  const key = (line: Line) => line.text.replace(/\d+/g, "#").toLowerCase();
  const times = new Map<string, number>();
  for (const line of outer) {
    times.set(key(line), (times.get(key(line)) ?? 0) + 1);
  }
  return lines.filter(
    (line) =>
      !outer.has(line) ||
      !(PAGE_NUMBER.test(line.text) || (times.get(key(line)) ?? 0) >= 3),
  );
}

const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

const BULLET = /^[•●○▪■□◦‣►–*]\s+/;
const NUMBERED = /^(?:\d{1,2}|[a-z])[.)]\s/i;

function paragraphs(lines: Line[]): string {
  const width = median(lines.map((l) => l.right - l.left));
  const gaps = lines.flatMap((line, i) => {
    const before = lines[i - 1];
    const gap = before?.page === line.page ? before.y - line.y : 0;
    return gap > 0 ? [gap] : [];
  });
  const spacing = median(gaps);

  const starts = (before: Line, line: Line) => {
    const ended = endsSentence(before.text);
    const short = before.right - before.left < width * 0.8;
    const indent = line.left - before.left;
    const indented = indent > line.size * 0.8 && indent < line.size * 6;
    const gap = before.y - line.y;
    if (BULLET.test(line.text)) return true;
    // The next page or column.
    if (before.page !== line.page || gap < 0)
      return ended && (short || /^\P{Ll}/u.test(line.text));
    const sameSize = Math.abs(line.size - before.size) <= before.size * 0.15;
    // The middle of a sentence, whatever the distance.
    if (!ended && sameSize && !short && /^\p{Ll}/u.test(line.text))
      return gap > line.size * 4;
    return (
      gap > spacing * 1.35 ||
      !sameSize ||
      ((ended || short) && NUMBERED.test(line.text)) ||
      (ended && (short || indented))
    );
  };

  const out: string[] = [];
  lines.forEach((line, i) => {
    const before = lines[i - 1];
    const last = out.at(-1);
    if (!before || last === undefined || starts(before, line))
      out.push(line.text);
    else out[out.length - 1] = joinLines(last, line.text, "remove");
  });
  return out.map((text) => text.replace(BULLET, "")).join("\n\n");
}
