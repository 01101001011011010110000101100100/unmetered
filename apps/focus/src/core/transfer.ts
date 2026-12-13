/**
 * Import and export of lists. Imports are untrusted: size-capped, parsed
 * line by line, every entry re-validated, duplicates dropped, and the
 * problems reported with line numbers.
 */
import {
  entryKey,
  parseEntry,
  type EntryKind,
  type ListEntry,
} from "./patterns";
import { MAX_LIST_ENTRIES, newId, type ListName } from "./settings";

export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
export const EXPORT_FORMAT = "unmetered-focus-list";

export interface ImportIssue {
  line: number;
  text: string;
  error: string;
}

export interface ImportResult {
  entries: { kind: EntryKind; value: string }[];
  issues: ImportIssue[];
  duplicates: number;
  /** Lines beyond MAX_LIST_ENTRIES that were not read. */
  truncated: number;
  error?: string;
}

const MAX_REPORTED_ISSUES = 50;

/** Reads JSON (ours, or an array of strings) or plain text (one entry per line, # comments). */
export function parseImport(
  text: string,
  byteLength = text.length,
): ImportResult {
  const result: ImportResult = {
    entries: [],
    issues: [],
    duplicates: 0,
    truncated: 0,
  };
  if (byteLength > MAX_IMPORT_BYTES)
    return { ...result, error: "The file is larger than 2 MB." };
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  if (!trimmed) return { ...result, error: "The file is empty." };

  let items: { text: string; kind?: EntryKind; line: number }[];
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    let data: unknown;
    try {
      data = JSON.parse(trimmed);
    } catch {
      return {
        ...result,
        error: "The file looks like JSON but could not be read.",
      };
    }
    const list = Array.isArray(data)
      ? data
      : data &&
          typeof data === "object" &&
          Array.isArray((data as Record<string, unknown>).entries)
        ? ((data as Record<string, unknown>).entries as unknown[])
        : null;
    if (!list) return { ...result, error: "No list found in this JSON file." };
    items = list.map((item, index) => {
      if (typeof item === "string") return { text: item, line: index + 1 };
      if (item && typeof item === "object") {
        const { value, kind } = item as Record<string, unknown>;
        return {
          text: typeof value === "string" ? value : "",
          kind:
            kind === "domain" || kind === "path" || kind === "keyword"
              ? kind
              : undefined,
          line: index + 1,
        };
      }
      return { text: "", line: index + 1 };
    });
  } else {
    items = trimmed
      .split(/\r?\n/)
      .map((line, index) => ({
        text: line.replace(/\s+#.*$/, "").trim(),
        line: index + 1,
      }))
      .filter((item) => item.text && !item.text.startsWith("#"));
    // "keyword:casino" is how text exports mark keywords.
    items = items.map((item) =>
      /^keyword:/i.test(item.text)
        ? { ...item, text: item.text.slice(8).trim(), kind: "keyword" as const }
        : item,
    );
  }

  if (items.length > MAX_LIST_ENTRIES) {
    result.truncated = items.length - MAX_LIST_ENTRIES;
    items = items.slice(0, MAX_LIST_ENTRIES);
  }
  const seen = new Set<string>();
  for (const item of items) {
    const parsed = parseEntry(item.text, item.kind);
    if (!parsed.ok) {
      if (result.issues.length < MAX_REPORTED_ISSUES)
        result.issues.push({
          line: item.line,
          text: item.text.slice(0, 80),
          error: parsed.error,
        });
      else result.issues.push({ line: item.line, text: "", error: "" });
      continue;
    }
    const key = entryKey(parsed);
    if (seen.has(key)) {
      result.duplicates++;
      continue;
    }
    seen.add(key);
    result.entries.push({ kind: parsed.kind, value: parsed.value });
  }
  return result;
}

/** Adds new entries to a list (merge) or replaces it; returns the list and how many were added. */
export function mergeEntries(
  list: readonly ListEntry[],
  incoming: readonly { kind: EntryKind; value: string }[],
  mode: "merge" | "replace",
  now: number,
): { list: ListEntry[]; added: number; skipped: number } {
  const base = mode === "replace" ? [] : [...list];
  const seen = new Set(base.map(entryKey));
  let added = 0;
  let skipped = 0;
  for (const entry of incoming) {
    const key = entryKey(entry);
    if (seen.has(key)) continue;
    if (base.length >= MAX_LIST_ENTRIES) {
      skipped++;
      continue;
    }
    seen.add(key);
    base.push({
      id: newId(),
      kind: entry.kind,
      value: entry.value,
      addedAt: now,
    });
    added++;
  }
  return { list: base, added, skipped };
}

export function exportJson(
  list: ListName,
  entries: readonly ListEntry[],
  now: number,
): string {
  return `${JSON.stringify(
    {
      format: EXPORT_FORMAT,
      version: 1,
      list,
      exportedAt: new Date(now).toISOString(),
      entries: entries.map(({ kind, value }) => ({ kind, value })),
    },
    null,
    2,
  )}\n`;
}

export function exportText(
  list: ListName,
  entries: readonly ListEntry[],
): string {
  const header = `# Unmetered Focus ${list === "block" ? "block" : "allow"} list\n`;
  return `${header}${entries
    .map((e) => (e.kind === "keyword" ? `keyword:${e.value}` : e.value))
    .join("\n")}\n`;
}
