/** Page ranges are 1-based and inclusive, as users type them. */
export interface PageRange {
  start: number;
  end: number;
}

export type RangeResult =
  | { ok: true; ranges: PageRange[] }
  | { ok: false; error: string };

const MAX_INPUT = 2000;

/**
 * Parses "1-3, 5, 8-", "-4", "7-5" (descending), "last", "odd", "even" or
 * "all". Pages past the end are an error rather than silently dropped.
 */
export function parsePageRanges(input: string, pageCount: number): RangeResult {
  if (!Number.isInteger(pageCount) || pageCount < 1)
    return { ok: false, error: "The document has no pages." };
  const text = input.trim().toLowerCase();
  if (!text) return { ok: false, error: "Enter at least one page or range." };
  if (text.length > MAX_INPUT)
    return { ok: false, error: "That range list is too long." };
  const ranges: PageRange[] = [];
  for (const raw of text.split(/[,;]+/)) {
    const part = raw.replace(/\s+/g, "");
    if (!part) continue;
    if (part === "all") {
      ranges.push({ start: 1, end: pageCount });
      continue;
    }
    if (part === "odd" || part === "even") {
      for (let p = part === "odd" ? 1 : 2; p <= pageCount; p += 2)
        ranges.push({ start: p, end: p });
      continue;
    }
    const match = /^(\d+|last)?(?:(-|–)(\d+|last)?)?$/.exec(part);
    if (!match || (!match[1] && !match[2]))
      return { ok: false, error: `"${raw.trim()}" is not a page or range.` };
    const value = (token: string | undefined, fallback: number) =>
      token === undefined
        ? fallback
        : token === "last"
          ? pageCount
          : Number(token);
    const start = value(match[1], 1);
    const end = match[2] ? value(match[3], pageCount) : start;
    for (const page of [start, end]) {
      if (page < 1) return { ok: false, error: "Pages start at 1." };
      if (page > pageCount)
        return {
          ok: false,
          error: `Page ${page} does not exist; the document has ${pageCount} page${pageCount === 1 ? "" : "s"}.`,
        };
    }
    ranges.push({ start, end });
  }
  if (ranges.length === 0)
    return { ok: false, error: "Enter at least one page or range." };
  if (ranges.length > 5000)
    return {
      ok: false,
      error: "That creates too many parts (more than 5,000).",
    };
  return { ok: true, ranges };
}

/** Expands ranges to 0-based page indexes in order (duplicates kept). */
export function rangesToIndexes(ranges: PageRange[]): number[] {
  const out: number[] = [];
  for (const { start, end } of ranges) {
    const step = end >= start ? 1 : -1;
    for (let p = start; ; p += step) {
      out.push(p - 1);
      if (p === end) break;
    }
  }
  return out;
}

/** Unique, sorted 0-based indexes (for "which pages does this apply to"). */
export function rangesToPageSet(ranges: PageRange[]): number[] {
  return [...new Set(rangesToIndexes(ranges))].sort((a, b) => a - b);
}

export function splitEvery(every: number, pageCount: number): PageRange[] {
  const n = Math.max(1, Math.floor(every));
  const out: PageRange[] = [];
  for (let start = 1; start <= pageCount; start += n)
    out.push({ start, end: Math.min(pageCount, start + n - 1) });
  return out;
}

export function formatRange({ start, end }: PageRange): string {
  return start === end ? `${start}` : `${start}-${end}`;
}

/** Compact label for a list of 0-based indexes: [0,1,2,4] -> "1-3, 5". */
export function describeIndexes(indexes: number[]): string {
  const sorted = [...new Set(indexes)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i];
    while (i + 1 < sorted.length && sorted[i + 1] === sorted[i] + 1) i++;
    parts.push(formatRange({ start: start + 1, end: sorted[i] + 1 }));
  }
  return parts.join(", ");
}
