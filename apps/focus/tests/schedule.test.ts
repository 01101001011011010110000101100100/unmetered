// Schedules are evaluated in local time; pin a zone with DST for these tests.
process.env.TZ = "America/New_York";

import { afterAll, describe, expect, it } from "vitest";
import {
  activeUntil,
  activeWindow,
  describeDays,
  formatClock,
  isActive,
  nextBoundary,
  parseClock,
} from "../src/core/schedule";
import type { Schedule } from "../src/core/settings";

afterAll(() => {
  delete process.env.TZ;
});

const at = (y: number, m: number, d: number, h = 0, min = 0) =>
  new Date(y, m - 1, d, h, min).getTime();
const schedule = (over: Partial<Schedule>): Schedule => ({
  id: "s1",
  name: "Work",
  enabled: true,
  days: [1, 2, 3, 4, 5],
  start: 9 * 60,
  end: 17 * 60,
  list: "block",
  ...over,
});

describe("schedule evaluation", () => {
  // 2026-12-14 is a Monday.
  it("is active inside the window on selected days only", () => {
    const work = schedule({});
    expect(isActive(work, at(2026, 12, 14, 8, 59))).toBe(false);
    expect(isActive(work, at(2026, 12, 14, 9, 0))).toBe(true);
    expect(isActive(work, at(2026, 12, 14, 16, 59))).toBe(true);
    expect(isActive(work, at(2026, 12, 14, 17, 0))).toBe(false);
    expect(isActive(work, at(2026, 12, 13, 12))).toBe(false); // Sunday
  });

  it("handles windows that cross midnight on the starting day", () => {
    const night = schedule({ days: [5], start: 22 * 60, end: 2 * 60 }); // Friday night
    expect(isActive(night, at(2026, 12, 18, 23))).toBe(true); // Fri 23:00
    expect(isActive(night, at(2026, 12, 19, 1, 30))).toBe(true); // Sat 01:30
    expect(isActive(night, at(2026, 12, 19, 2))).toBe(false);
    expect(isActive(night, at(2026, 12, 18, 1))).toBe(false); // Fri 01:00 belongs to Thursday
    expect(activeWindow(night, at(2026, 12, 19, 0, 5))).toEqual({
      start: at(2026, 12, 18, 22),
      end: at(2026, 12, 19, 2),
    });
  });

  it("treats start = end as all day and merges consecutive days for 'until'", () => {
    const allDay = schedule({ days: [1, 2], start: 0, end: 0 });
    expect(isActive(allDay, at(2026, 12, 14, 0))).toBe(true);
    expect(isActive(allDay, at(2026, 12, 15, 23, 59))).toBe(true);
    expect(isActive(allDay, at(2026, 12, 16, 0))).toBe(false);
    expect(activeUntil(allDay, at(2026, 12, 14, 10))).toBe(at(2026, 12, 16, 0));
  });

  it("ignores disabled schedules and schedules without days", () => {
    expect(isActive(schedule({ enabled: false }), at(2026, 12, 14, 10))).toBe(
      false,
    );
    expect(isActive(schedule({ days: [] }), at(2026, 12, 14, 10))).toBe(false);
  });

  it("finds the next boundary, including across days", () => {
    const work = schedule({});
    expect(nextBoundary([work], at(2026, 12, 14, 8))).toBe(at(2026, 12, 14, 9));
    expect(nextBoundary([work], at(2026, 12, 14, 10))).toBe(
      at(2026, 12, 14, 17),
    );
    expect(nextBoundary([work], at(2026, 12, 18, 18))).toBe(
      at(2026, 12, 21, 9),
    ); // Fri → Mon
    expect(nextBoundary([], at(2026, 12, 14))).toBeNull();
    expect(
      nextBoundary([schedule({ enabled: false })], at(2026, 12, 14)),
    ).toBeNull();
  });

  it("follows wall-clock time across DST changes", () => {
    // 2026-03-08: clocks go 02:00 → 03:00 in New York. 2026-11-01: 02:00 → 01:00.
    const early = schedule({ days: [0], start: 1 * 60, end: 4 * 60 });
    const springStart = at(2026, 3, 8, 1);
    const springEnd = at(2026, 3, 8, 4);
    expect(springEnd - springStart).toBe(2 * 3_600_000); // one hour shorter
    expect(isActive(early, at(2026, 3, 8, 3, 30))).toBe(true);
    expect(activeUntil(early, at(2026, 3, 8, 1, 30))).toBe(springEnd);
    const fallStart = at(2026, 11, 1, 1);
    const fallEnd = at(2026, 11, 1, 4);
    expect(fallEnd - fallStart).toBe(4 * 3_600_000); // one hour longer
    expect(isActive(early, fallStart + 2.5 * 3_600_000)).toBe(true);
    // A start inside the spring-forward gap is moved forward by the gap,
    // as the browser resolves it: 02:30 becomes 03:30.
    const gap = schedule({ days: [0], start: 2 * 60 + 30, end: 5 * 60 });
    expect(isActive(gap, at(2026, 3, 8, 3, 15))).toBe(false);
    expect(isActive(gap, at(2026, 3, 8, 3, 30))).toBe(true);
    expect(isActive(gap, at(2026, 3, 8, 4, 59))).toBe(true);
    expect(isActive(gap, at(2026, 3, 8, 5))).toBe(false);
  });
});

describe("clock and day helpers", () => {
  it("formats and parses clock times", () => {
    expect(formatClock(0)).toBe("00:00");
    expect(formatClock(9 * 60 + 5)).toBe("09:05");
    expect(formatClock(1440)).toBe("00:00");
    expect(parseClock("9:30")).toBe(570);
    expect(parseClock("24:00")).toBeNull();
    expect(parseClock("12:60")).toBeNull();
    expect(parseClock("noon")).toBeNull();
  });
  it("describes day sets", () => {
    expect(describeDays([1, 2, 3, 4, 5])).toBe("Weekdays");
    expect(describeDays([0, 6])).toBe("Weekends");
    expect(describeDays([0, 1, 2, 3, 4, 5, 6])).toBe("Every day");
    expect(describeDays([1, 2, 3, 5])).toBe("Mon–Wed, Fri");
    expect(describeDays([])).toBe("No days");
  });
});
