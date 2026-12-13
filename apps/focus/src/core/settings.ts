/**
 * Settings model, defaults and validation. Everything read from storage or an
 * import goes through parseSettings(): unknown, malformed or hostile values
 * fall back to safe defaults field by field instead of erasing the rest.
 */
import {
  entryKey,
  parseEntry,
  type EntryKind,
  type ListEntry,
} from "./patterns";

export type ListName = "block" | "allow";

export interface Schedule {
  id: string;
  name: string;
  enabled: boolean;
  /** Days of week, 0 = Sunday … 6 = Saturday. */
  days: number[];
  /** Minutes after local midnight, 0–1439. end < start crosses midnight; end = start means all day. */
  start: number;
  end: number;
  list: ListName;
}

export interface TimerConfig {
  focusMinutes: number;
  breakMinutes: number;
  longBreakMinutes: number;
  /** A long break after every N focus rounds; 0 = never. */
  longBreakEvery: number;
  rounds: number;
  /** Which list applies during focus phases. */
  list: ListName;
  /** Start the next phase automatically. */
  autoStart: boolean;
  notify: boolean;
  sound: boolean;
}

export interface Friction {
  /** Offer "Unblock for a few minutes" on the blocked page. */
  allowUnblock: boolean;
  unblockMinutes: number;
  /** Seconds to wait before the unblock button works (0 = none). */
  waitSeconds: number;
  requirePhrase: boolean;
  phrase: string;
  /** No unblocking or weakening changes while a focus phase runs. */
  lockDuringFocus: boolean;
  /** No unblocking or weakening changes while a schedule is active. */
  lockDuringSchedules: boolean;
}

export interface Settings {
  version: typeof SETTINGS_VERSION;
  /** Block the block list at all times (otherwise only in schedules and focus). */
  alwaysBlock: boolean;
  blockList: ListEntry[];
  allowList: ListEntry[];
  schedules: Schedule[];
  timer: TimerConfig;
  friction: Friction;
  /** Show a motivational line on the blocked page. */
  showQuote: boolean;
  /** Keep local statistics (focus minutes, blocks per site per day). */
  recordStats: boolean;
}

export const SETTINGS_VERSION = 1;
export const MAX_LIST_ENTRIES = 20_000;
export const MAX_SCHEDULES = 50;
export const DEFAULT_PHRASE = "I am choosing to spend my time here";

export const LIMITS = {
  focusMinutes: [1, 240],
  breakMinutes: [1, 120],
  longBreakMinutes: [1, 240],
  longBreakEvery: [0, 12],
  rounds: [1, 24],
  unblockMinutes: [1, 120],
  waitSeconds: [0, 600],
} as const;

export const DEFAULT_TIMER: TimerConfig = {
  focusMinutes: 25,
  breakMinutes: 5,
  longBreakMinutes: 15,
  longBreakEvery: 4,
  rounds: 4,
  list: "block",
  autoStart: true,
  notify: true,
  sound: false,
};

export const DEFAULT_FRICTION: Friction = {
  allowUnblock: true,
  unblockMinutes: 5,
  waitSeconds: 10,
  requirePhrase: false,
  phrase: DEFAULT_PHRASE,
  lockDuringFocus: false,
  lockDuringSchedules: false,
};

export function defaultSettings(): Settings {
  return {
    version: SETTINGS_VERSION,
    alwaysBlock: true,
    blockList: [],
    allowList: [],
    schedules: [],
    timer: { ...DEFAULT_TIMER },
    friction: { ...DEFAULT_FRICTION },
    showQuote: true,
    recordStats: true,
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function clampInt(
  value: unknown,
  [min, max]: readonly [number, number],
  fallback: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

const bool = (value: unknown, fallback: boolean) =>
  typeof value === "boolean" ? value : fallback;

const listName = (value: unknown, fallback: ListName): ListName =>
  value === "block" || value === "allow" ? value : fallback;

// Control characters plus the Unicode line and paragraph separators.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/g;

/** Short printable text: control characters removed, trimmed, capped. */
export function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(CONTROL, " ").trim().slice(0, max);
}

let idCounter = 0;
/** Short unique id; crypto when available. */
export function newId(prefix = "e"): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  idCounter = (idCounter + 1) % 1_000_000;
  return `${prefix}${random}${idCounter.toString(36)}`;
}

const ID = /^[a-z0-9_-]{1,40}$/i;

/** Validates stored list entries, re-normalizing every value and dropping duplicates. */
export function parseList(raw: unknown): ListEntry[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: ListEntry[] = [];
  for (const item of raw.slice(0, MAX_LIST_ENTRIES * 2)) {
    if (!isRecord(item) || typeof item.value !== "string") continue;
    const kind = ["domain", "path", "keyword"].includes(item.kind as string)
      ? (item.kind as EntryKind)
      : undefined;
    const parsed = parseEntry(item.value, kind);
    if (!parsed.ok) continue;
    const entry: ListEntry = {
      id: typeof item.id === "string" && ID.test(item.id) ? item.id : newId(),
      kind: parsed.kind,
      value: parsed.value,
      addedAt:
        typeof item.addedAt === "number" && Number.isFinite(item.addedAt)
          ? item.addedAt
          : 0,
    };
    const key = entryKey(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
    if (out.length >= MAX_LIST_ENTRIES) break;
  }
  return out;
}

export function parseSchedule(raw: unknown): Schedule | null {
  if (!isRecord(raw)) return null;
  const days = Array.isArray(raw.days)
    ? [
        ...new Set(
          raw.days.filter(
            (day): day is number =>
              Number.isInteger(day) && day >= 0 && day <= 6,
          ),
        ),
      ].sort()
    : [];
  return {
    id: typeof raw.id === "string" && ID.test(raw.id) ? raw.id : newId("s"),
    name: cleanText(raw.name, 60) || "Schedule",
    enabled: bool(raw.enabled, true),
    days,
    start: clampInt(raw.start, [0, 1439], 9 * 60),
    end: clampInt(raw.end, [0, 1439], 17 * 60),
    list: listName(raw.list, "block"),
  };
}

export function parseTimerConfig(raw: unknown): TimerConfig {
  const value = isRecord(raw) ? raw : {};
  const d = DEFAULT_TIMER;
  return {
    focusMinutes: clampInt(
      value.focusMinutes,
      LIMITS.focusMinutes,
      d.focusMinutes,
    ),
    breakMinutes: clampInt(
      value.breakMinutes,
      LIMITS.breakMinutes,
      d.breakMinutes,
    ),
    longBreakMinutes: clampInt(
      value.longBreakMinutes,
      LIMITS.longBreakMinutes,
      d.longBreakMinutes,
    ),
    longBreakEvery: clampInt(
      value.longBreakEvery,
      LIMITS.longBreakEvery,
      d.longBreakEvery,
    ),
    rounds: clampInt(value.rounds, LIMITS.rounds, d.rounds),
    list: listName(value.list, d.list),
    autoStart: bool(value.autoStart, d.autoStart),
    notify: bool(value.notify, d.notify),
    sound: bool(value.sound, d.sound),
  };
}

export function parseFriction(raw: unknown): Friction {
  const value = isRecord(raw) ? raw : {};
  const d = DEFAULT_FRICTION;
  return {
    allowUnblock: bool(value.allowUnblock, d.allowUnblock),
    unblockMinutes: clampInt(
      value.unblockMinutes,
      LIMITS.unblockMinutes,
      d.unblockMinutes,
    ),
    waitSeconds: clampInt(value.waitSeconds, LIMITS.waitSeconds, d.waitSeconds),
    requirePhrase: bool(value.requirePhrase, d.requirePhrase),
    phrase: cleanText(value.phrase, 120) || d.phrase,
    lockDuringFocus: bool(value.lockDuringFocus, d.lockDuringFocus),
    lockDuringSchedules: bool(value.lockDuringSchedules, d.lockDuringSchedules),
  };
}

/**
 * Parses stored settings of any version. Version 0 (no version field) is
 * treated as the current shape; future migrations add steps here. Values
 * from a newer, unknown version are read field by field the same way.
 */
export function parseSettings(raw: unknown): Settings {
  const value = isRecord(raw) ? raw : {};
  const d = defaultSettings();
  const schedules = Array.isArray(value.schedules)
    ? value.schedules
        .slice(0, MAX_SCHEDULES)
        .map(parseSchedule)
        .filter((s): s is Schedule => s !== null)
    : [];
  const ids = new Set<string>();
  for (const schedule of schedules) {
    if (ids.has(schedule.id)) schedule.id = newId("s");
    ids.add(schedule.id);
  }
  return {
    version: SETTINGS_VERSION,
    alwaysBlock: bool(value.alwaysBlock, d.alwaysBlock),
    blockList: parseList(value.blockList),
    allowList: parseList(value.allowList),
    schedules,
    timer: parseTimerConfig(value.timer),
    friction: parseFriction(value.friction),
    showQuote: bool(value.showQuote, d.showQuote),
    recordStats: bool(value.recordStats, d.recordStats),
  };
}

export const listKey = (list: ListName) =>
  list === "block" ? "blockList" : "allowList";

/** Applies a partial update from the options page and re-validates the result. */
export function applyPatch(
  settings: Settings,
  patch: {
    alwaysBlock?: unknown;
    schedules?: unknown;
    timer?: unknown;
    friction?: unknown;
    showQuote?: unknown;
    recordStats?: unknown;
  },
): Settings {
  const merged: Record<string, unknown> = { ...settings };
  if ("alwaysBlock" in patch) merged.alwaysBlock = patch.alwaysBlock;
  if ("showQuote" in patch) merged.showQuote = patch.showQuote;
  if ("recordStats" in patch) merged.recordStats = patch.recordStats;
  if ("schedules" in patch) merged.schedules = patch.schedules;
  if (isRecord(patch.timer))
    merged.timer = { ...settings.timer, ...patch.timer };
  if (isRecord(patch.friction))
    merged.friction = { ...settings.friction, ...patch.friction };
  return parseSettings(merged);
}
