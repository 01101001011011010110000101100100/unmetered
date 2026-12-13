/**
 * Schedule evaluation in local wall-clock time. All functions take `now` (ms
 * since epoch) so tests can inject any clock and time zone. Wall-clock
 * arithmetic goes through `new Date(y, m, d, h, min)`, so DST gaps and
 * overlaps are resolved the way the browser resolves them: a time that does
 * not exist on a spring-forward day moves forward by the gap (02:30 → 03:30),
 * and a repeated hour on a fall-back day uses its first occurrence.
 */
import type { Schedule } from "./settings";

const DAY_MINUTES = 24 * 60;

const minutesOf = (date: Date) => date.getHours() * 60 + date.getMinutes();

/** Local midnight of the day containing `date`, shifted by `dayOffset` days. */
function dayStart(date: Date, dayOffset = 0): Date {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + dayOffset,
  );
}

function at(day: Date, minutes: number): number {
  return new Date(
    day.getFullYear(),
    day.getMonth(),
    day.getDate(),
    Math.floor(minutes / 60),
    minutes % 60,
  ).getTime();
}

/**
 * The window of `schedule` that contains `now`, as [start, end) timestamps,
 * or null. Windows start on a selected day; one that crosses midnight
 * continues into the next morning.
 */
export function activeWindow(
  schedule: Schedule,
  now: number,
): { start: number; end: number } | null {
  if (!schedule.enabled || schedule.days.length === 0) return null;
  const date = new Date(now);
  // A window that began today or (when crossing midnight) yesterday.
  for (const offset of [0, -1]) {
    const day = dayStart(date, offset);
    if (!schedule.days.includes(day.getDay())) continue;
    const start = at(day, schedule.start);
    const end =
      schedule.end > schedule.start
        ? at(day, schedule.end)
        : at(dayStart(day, 1), schedule.end); // crosses midnight or all day
    if (now >= start && now < end) return { start, end };
  }
  return null;
}

export function isActive(schedule: Schedule, now: number): boolean {
  return activeWindow(schedule, now) !== null;
}

/**
 * When an active schedule ends, merging back-to-back windows (for example
 * an all-day schedule on consecutive days) so "until" reads correctly.
 */
export function activeUntil(schedule: Schedule, now: number): number | null {
  let window = activeWindow(schedule, now);
  if (!window) return null;
  let end = window.end;
  for (let i = 0; i < 8; i++) {
    window = activeWindow(schedule, end);
    if (!window || window.end <= end) break;
    end = window.end;
  }
  return end;
}

/**
 * The next time after `now` at which any enabled schedule starts or ends.
 * Used to set the next alarm; recomputation then decides what changed.
 */
export function nextBoundary(
  schedules: readonly Schedule[],
  now: number,
): number | null {
  let best: number | null = null;
  const date = new Date(now);
  for (const schedule of schedules) {
    if (!schedule.enabled || schedule.days.length === 0) continue;
    for (let offset = -1; offset <= 8; offset++) {
      const day = dayStart(date, offset);
      if (!schedule.days.includes(day.getDay())) continue;
      const start = at(day, schedule.start);
      const end =
        schedule.end > schedule.start
          ? at(day, schedule.end)
          : at(dayStart(day, 1), schedule.end);
      for (const time of [start, end])
        if (time > now && (best === null || time < best)) best = time;
    }
  }
  return best;
}

/** "09:00" ↔ minutes. */
export function formatClock(minutes: number): string {
  const m = ((Math.round(minutes) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

export function parseClock(text: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 23 || m > 59) return null;
  return h * 60 + m;
}

export const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Mon–Fri", "Every day", "Sat, Sun". */
export function describeDays(days: readonly number[]): string {
  const set = [...new Set(days)].sort();
  if (set.length === 0) return "No days";
  if (set.length === 7) return "Every day";
  if (set.join() === "1,2,3,4,5") return "Weekdays";
  if (set.join() === "0,6") return "Weekends";
  // Collapse runs Monday-first: Mon–Wed, Fri.
  const order = [1, 2, 3, 4, 5, 6, 0].filter((d) => set.includes(d));
  const runs: number[][] = [];
  for (const day of order) {
    const run = runs.at(-1);
    const prev = run?.at(-1);
    if (run && prev !== undefined && (prev + 1) % 7 === day && prev !== 0)
      run.push(day);
    else runs.push([day]);
  }
  return runs
    .map((run) =>
      run.length >= 3
        ? `${DAY_NAMES[run[0]!]}–${DAY_NAMES[run.at(-1)!]}`
        : run.map((d) => DAY_NAMES[d]).join(", "),
    )
    .join(", ");
}

export { minutesOf };
