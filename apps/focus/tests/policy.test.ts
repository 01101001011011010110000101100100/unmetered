import { describe, expect, it } from "vitest";
import {
  compileRules,
  DOMAINS_PER_RULE,
  projectRule,
  sameRules,
} from "../src/core/dnr";
import { lockState, canUnblock } from "../src/core/lock";
import {
  addUnblock,
  computePolicy,
  findBlock,
  modeUntil,
  nextWake,
  parseUnblocks,
} from "../src/core/policy";
import {
  defaultSettings,
  parseSettings,
  type Settings,
} from "../src/core/settings";
import { IDLE, start } from "../src/core/timer";

const T0 = new Date(2026, 11, 14, 10, 0).getTime(); // Monday 10:00 local
const MIN = 60_000;
const settings = (
  over: Partial<Settings> = {},
  lists: { block?: string[]; allow?: string[] } = {},
) =>
  parseSettings({
    ...defaultSettings(),
    blockList: (lists.block ?? []).map((value) => ({ value })),
    allowList: (lists.allow ?? []).map((value) => ({ value })),
    ...over,
  });
const work = {
  id: "work",
  name: "Work hours",
  enabled: true,
  days: [1, 2, 3, 4, 5],
  start: 9 * 60,
  end: 17 * 60,
  list: "block" as const,
};

describe("computePolicy", () => {
  it("is off when nothing is active", () => {
    expect(computePolicy(settings({ alwaysBlock: false }), IDLE, T0).mode).toBe(
      "off",
    );
  });
  it("blocks the block list when always-on", () => {
    const policy = computePolicy(settings(), IDLE, T0);
    expect(policy).toEqual({
      mode: "block",
      sources: [{ kind: "always", list: "block" }],
    });
    expect(modeUntil(policy)).toBeNull();
  });
  it("activates schedules and reports when they end", () => {
    const s = settings({ alwaysBlock: false, schedules: [work] });
    const policy = computePolicy(s, IDLE, T0);
    expect(policy.mode).toBe("block");
    expect(modeUntil(policy)).toBe(new Date(2026, 11, 14, 17, 0).getTime());
    expect(
      computePolicy(s, IDLE, new Date(2026, 11, 14, 18).getTime()).mode,
    ).toBe("off");
  });
  it("lets an allow-list source win over block sources", () => {
    const s = settings({
      timer: { ...defaultSettings().timer, list: "allow" },
    });
    const timer = start(s.timer, T0).state;
    const policy = computePolicy(s, timer, T0);
    expect(policy.mode).toBe("allow");
    expect(modeUntil(policy)).toBe(T0 + 25 * MIN);
  });
  it("does not block during breaks or while waiting", () => {
    const s = settings({ alwaysBlock: false });
    const timer = start({ ...s.timer, autoStart: false }, T0).state;
    expect(computePolicy(s, timer, T0).mode).toBe("block");
    const waiting = {
      ...timer,
      status: "waiting" as const,
      phase: "break" as const,
    };
    expect(computePolicy(s, waiting, T0).mode).toBe("off");
  });
});

describe("findBlock", () => {
  const s = settings(
    {},
    {
      block: ["youtube.com/shorts", "reddit.com", "casino"],
      allow: ["docs.example.com"],
    },
  );
  const block = computePolicy(s, IDLE, T0);
  it("names the entry that blocked a URL", () => {
    expect(
      findBlock("https://old.reddit.com/r/x", s, block, [], T0),
    ).toMatchObject({
      host: "old.reddit.com",
      reason: { kind: "entry", entry: { value: "reddit.com" } },
    });
    expect(
      findBlock("https://youtube.com/shorts/1", s, block, [], T0)?.reason,
    ).toMatchObject({
      entry: { kind: "path" },
    });
    expect(findBlock("https://youtube.com/watch", s, block, [], T0)).toBeNull();
    expect(
      findBlock("https://luckycasino.example/", s, block, [], T0),
    ).not.toBeNull();
  });
  it("never blocks non-web URLs", () => {
    for (const url of [
      "chrome://settings",
      "chrome-extension://abc/x.html",
      "file:///x",
      "about:blank",
      "junk",
    ])
      expect(findBlock(url, s, block, [], T0)).toBeNull();
  });
  it("honours temporary unblocks until they expire", () => {
    const unblocks = addUnblock([], "reddit.com", T0 + 5 * MIN, T0);
    expect(
      findBlock("https://www.reddit.com/", s, block, unblocks, T0 + MIN),
    ).toBeNull();
    expect(
      findBlock("https://www.reddit.com/", s, block, unblocks, T0 + 6 * MIN),
    ).not.toBeNull();
  });
  it("in allow-list mode blocks everything except allowed sites", () => {
    const s2 = settings(
      { timer: { ...s.timer, list: "allow" } },
      { allow: ["docs.example.com"] },
    );
    const policy = computePolicy(s2, start(s2.timer, T0).state, T0);
    expect(
      findBlock("https://docs.example.com/a", s2, policy, [], T0),
    ).toBeNull();
    expect(
      findBlock("https://example.com/", s2, policy, [], T0)?.reason,
    ).toEqual({ kind: "notAllowed", list: "allow" });
  });
});

describe("parseUnblocks", () => {
  it("drops expired, malformed and overlong unblocks", () => {
    expect(
      parseUnblocks(
        [
          { host: "Reddit.com", until: T0 + MIN },
          { host: "old.com", until: T0 - 1 },
          { host: "x", until: T0 + MIN },
          { host: "forever.com", until: T0 + 1e12 },
          "junk",
          null,
        ],
        T0,
      ),
    ).toEqual([{ host: "reddit.com", until: T0 + MIN }]);
    expect(parseUnblocks({}, T0)).toEqual([]);
  });
});

describe("nextWake", () => {
  it("picks the soonest of timer end, schedule boundary and unblock expiry", () => {
    const s = settings({ schedules: [work] });
    const timer = start(s.timer, T0).state;
    expect(nextWake(s, timer, [], T0)).toBe(T0 + 25 * MIN);
    expect(
      nextWake(s, timer, [{ host: "a.com", until: T0 + 2 * MIN }], T0),
    ).toBe(T0 + 2 * MIN);
    expect(nextWake(s, IDLE, [], T0)).toBe(
      new Date(2026, 11, 14, 17).getTime(),
    );
    expect(nextWake(settings(), IDLE, [], T0)).toBeNull();
  });
});

describe("compileRules", () => {
  it("emits nothing when blocking is off", () => {
    const s = settings({ alwaysBlock: false }, { block: ["a.com"] });
    expect(compileRules(s, computePolicy(s, IDLE, T0), []).rules).toEqual([]);
  });
  it("packs domains into requestDomains and turns paths and keywords into url filters", () => {
    const s = settings(
      {},
      { block: ["b.com", "a.com", "youtube.com/shorts", "casino"] },
    );
    const { rules, skipped } = compileRules(s, computePolicy(s, IDLE, T0), []);
    expect(skipped).toBe(0);
    expect(rules).toEqual([
      {
        id: 1,
        priority: 1,
        action: { type: "block" },
        condition: {
          requestDomains: ["a.com", "b.com"],
          resourceTypes: ["main_frame", "sub_frame"],
        },
      },
      {
        id: 2,
        priority: 1,
        action: { type: "block" },
        condition: {
          urlFilter: "casino",
          resourceTypes: ["main_frame", "sub_frame"],
        },
      },
      {
        id: 3,
        priority: 1,
        action: { type: "block" },
        condition: {
          urlFilter: "||youtube.com/shorts",
          resourceTypes: ["main_frame", "sub_frame"],
        },
      },
    ]);
  });
  it("is deterministic regardless of list order (stable ids)", () => {
    const a = settings({}, { block: ["x.com", "y.com", "k1", "z.com/p"] });
    const b = settings({}, { block: ["z.com/p", "k1", "y.com", "x.com"] });
    expect(compileRules(a, computePolicy(a, IDLE, T0), []).rules).toEqual(
      compileRules(b, computePolicy(b, IDLE, T0), []).rules,
    );
  });
  it("compiles allow-list mode as block-all plus higher-priority allows", () => {
    const s = settings(
      {
        alwaysBlock: false,
        timer: { ...defaultSettings().timer, list: "allow" },
      },
      { allow: ["docs.example.com", "example.org/wiki"] },
    );
    const policy = computePolicy(s, start(s.timer, T0).state, T0);
    const { rules } = compileRules(
      s,
      policy,
      addUnblock([], "news.com", T0 + MIN, T0),
    );
    expect(
      rules.map((r) => [
        r.priority,
        r.action.type,
        r.condition.requestDomains ?? r.condition.urlFilter ?? "*",
      ]),
    ).toEqual([
      [3, "allow", ["news.com"]],
      [1, "block", "*"],
      [2, "allow", ["docs.example.com"]],
      [2, "allow", "||example.org/wiki"],
    ]);
    expect(rules[1]!.condition.resourceTypes).toEqual(["main_frame"]);
  });
  it("chunks large domain lists and respects the rule limit", () => {
    const domains = Array.from({ length: 2_500 }, (_, i) => `site${i}.com`);
    const keywords = Array.from({ length: 30 }, (_, i) => `kw${i}`);
    const s = settings({}, { block: [...domains, ...keywords] });
    const policy = computePolicy(s, IDLE, T0);
    const all = compileRules(s, policy, []);
    expect(all.rules.filter((r) => r.condition.requestDomains)).toHaveLength(
      Math.ceil(2_500 / DOMAINS_PER_RULE),
    );
    expect(all.rules).toHaveLength(3 + 30);
    expect(new Set(all.rules.map((r) => r.id)).size).toBe(all.rules.length);
    const limited = compileRules(s, policy, [], 10);
    expect(limited.rules).toHaveLength(10);
    expect(limited.skipped).toBe(23);
  });
  it("compares installed rules regardless of order and extra fields", () => {
    const s = settings({}, { block: ["a.com", "k1"] });
    const { rules } = compileRules(s, computePolicy(s, IDLE, T0), []);
    const fromChrome = [...rules].reverse().map((r) => ({
      ...r,
      condition: { ...r.condition, isUrlFilterCaseSensitive: false },
    }));
    expect(sameRules(fromChrome, rules)).toBe(true);
    expect(sameRules(rules.slice(1), rules)).toBe(false);
    expect(projectRule(null)).toBeNull();
  });
});

describe("locks", () => {
  const base = settings({
    friction: { ...defaultSettings().friction, lockDuringFocus: true },
  });
  const policy = computePolicy(base, IDLE, T0);
  it("locks during focus when enabled", () => {
    const timer = start(base.timer, T0).state;
    const lock = lockState({
      friction: base.friction,
      timer,
      policy,
      hasPassword: false,
      unlockedUntil: 0,
      now: T0,
    });
    expect(lock).toEqual({
      locked: true,
      reason: "focus",
      until: T0 + 25 * MIN,
    });
    expect(canUnblock(base.friction, lock)).toBe(false);
  });
  it("locks with a password until unlocked, but still allows temporary unblocks", () => {
    const lock = lockState({
      friction: base.friction,
      timer: IDLE,
      policy,
      hasPassword: true,
      unlockedUntil: 0,
      now: T0,
    });
    expect(lock.reason).toBe("password");
    expect(canUnblock(base.friction, lock)).toBe(true);
    expect(
      lockState({
        friction: base.friction,
        timer: IDLE,
        policy,
        hasPassword: true,
        unlockedUntil: T0 + 1,
        now: T0,
      }).locked,
    ).toBe(false);
  });
  it("locks during schedules when enabled", () => {
    const s = settings({
      schedules: [work],
      friction: { ...defaultSettings().friction, lockDuringSchedules: true },
    });
    const lock = lockState({
      friction: s.friction,
      timer: IDLE,
      policy: computePolicy(s, IDLE, T0),
      hasPassword: false,
      unlockedUntil: 0,
      now: T0,
    });
    expect(lock).toMatchObject({ locked: true, reason: "schedule" });
  });
});
