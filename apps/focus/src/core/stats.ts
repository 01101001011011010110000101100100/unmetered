/**
 * Local statistics, kept per local calendar day: focus rounds completed,
 * focus minutes and how often each blocked site was blocked. Bounded: at
 * most MAX_DAYS days and MAX_SITES_PER_DAY sites per day.
 */

export interface DayStats {
  focusSessions: number;
  focusMs: number;
  blocks: Record<string, number>;
}

export interface Stats {
  version: 1;
  days: Record<string, DayStats>;
}

export const MAX_DAYS = 400;
export const MAX_SITES_PER_DAY = 200;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const HOST = /^[a-z0-9.-]{1,253}$/;

export const emptyStats = (): Stats => ({ version: 1, days: {} });

/** Local calendar day, "YYYY-MM-DD". */
export function dayKey(now: number): string {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const count = (value: unknown, max: number) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.min(max, Math.round(value))
    : 0;

export function parseStats(raw: unknown): Stats {
  const stats = emptyStats();
  if (!raw || typeof raw !== "object") return stats;
  const days = (raw as Record<string, unknown>).days;
  if (!days || typeof days !== "object") return stats;
  const keys = Object.keys(days)
    .filter((k) => DAY_KEY.test(k))
    .sort()
    .slice(-MAX_DAYS);
  for (const key of keys) {
    const day = (days as Record<string, unknown>)[key];
    if (!day || typeof day !== "object") continue;
    const d = day as Record<string, unknown>;
    const blocks: Record<string, number> = Object.create(null);
    if (d.blocks && typeof d.blocks === "object")
      for (const [host, n] of Object.entries(
        d.blocks as Record<string, unknown>,
      ).slice(0, MAX_SITES_PER_DAY * 2))
        if (HOST.test(host) && count(n, 1e7) > 0) blocks[host] = count(n, 1e7);
    stats.days[key] = {
      focusSessions: count(d.focusSessions, 1e5),
      focusMs: count(d.focusMs, 24 * 3_600_000),
      blocks: trimSites(blocks),
    };
  }
  return stats;
}

function trimSites(blocks: Record<string, number>): Record<string, number> {
  const entries = Object.entries(blocks);
  if (entries.length <= MAX_SITES_PER_DAY) return blocks;
  return Object.fromEntries(
    entries
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .slice(0, MAX_SITES_PER_DAY),
  );
}

function withDay(
  stats: Stats,
  key: string,
  update: (day: DayStats) => DayStats,
): Stats {
  const current = stats.days[key] ?? {
    focusSessions: 0,
    focusMs: 0,
    blocks: {},
  };
  const days = { ...stats.days, [key]: update(current) };
  const keys = Object.keys(days).sort();
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_DAYS)))
    delete days[old];
  return { version: 1, days };
}

export function addFocus(
  stats: Stats,
  now: number,
  ms: number,
  completed: boolean,
): Stats {
  if (!(ms > 0)) return stats;
  return withDay(stats, dayKey(now), (day) => ({
    ...day,
    focusMs: Math.min(24 * 3_600_000, day.focusMs + Math.round(ms)),
    focusSessions: day.focusSessions + (completed ? 1 : 0),
  }));
}

export function addBlock(stats: Stats, now: number, host: string): Stats {
  if (!HOST.test(host)) return stats;
  return withDay(stats, dayKey(now), (day) => ({
    ...day,
    blocks: trimSites({ ...day.blocks, [host]: (day.blocks[host] ?? 0) + 1 }),
  }));
}

export interface DayPoint {
  key: string;
  date: Date;
  focusMinutes: number;
  focusSessions: number;
  blocks: number;
}

/** The last `days` days ending today (oldest first), zero-filled. */
export function series(stats: Stats, now: number, days: number): DayPoint[] {
  const today = new Date(now);
  const out: DayPoint[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() - i,
    );
    const key = dayKey(date.getTime());
    const day = stats.days[key];
    out.push({
      key,
      date,
      focusMinutes: day ? Math.round(day.focusMs / 60_000) : 0,
      focusSessions: day?.focusSessions ?? 0,
      blocks: day ? Object.values(day.blocks).reduce((a, b) => a + b, 0) : 0,
    });
  }
  return out;
}

export interface Totals {
  focusMinutes: number;
  focusSessions: number;
  blocks: number;
  topSites: { host: string; count: number }[];
}

export function totals(
  stats: Stats,
  now: number,
  days: number,
  top = 8,
): Totals {
  const points = series(stats, now, days);
  const sites = new Map<string, number>();
  for (const point of points)
    for (const [host, n] of Object.entries(stats.days[point.key]?.blocks ?? {}))
      sites.set(host, (sites.get(host) ?? 0) + n);
  return {
    focusMinutes: points.reduce((a, p) => a + p.focusMinutes, 0),
    focusSessions: points.reduce((a, p) => a + p.focusSessions, 0),
    blocks: points.reduce((a, p) => a + p.blocks, 0),
    topSites: [...sites]
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .slice(0, top)
      .map(([host, count]) => ({ host, count })),
  };
}
