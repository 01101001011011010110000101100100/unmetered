import { describe, expect, it } from "vitest";
import { PRESETS, QUOTES, quoteFor } from "../src/core/content";
import {
  badgeText,
  formatCountdown,
  formatLeft,
  formatMinutes,
} from "../src/core/format";
import {
  isTrustedSender,
  parseRequest,
  phraseMatches,
} from "../src/core/messages";
import {
  hashPassword,
  parsePasswordRecord,
  validatePassword,
  verifyPassword,
} from "../src/core/password";
import { parseEntry } from "../src/core/patterns";
import {
  applyPatch,
  cleanText,
  defaultSettings,
  MAX_LIST_ENTRIES,
  parseSettings,
} from "../src/core/settings";
import {
  addBlock,
  addFocus,
  dayKey,
  emptyStats,
  MAX_DAYS,
  MAX_SITES_PER_DAY,
  parseStats,
  series,
  totals,
} from "../src/core/stats";
import {
  exportJson,
  exportText,
  MAX_IMPORT_BYTES,
  mergeEntries,
  parseImport,
} from "../src/core/transfer";

const T0 = new Date(2026, 11, 14, 10, 0).getTime();
const DAY = 86_400_000;

describe("parseSettings", () => {
  it("returns defaults for missing or junk input", () => {
    for (const raw of [undefined, null, 1, "x", [], { version: 99 }])
      expect(parseSettings(raw)).toEqual(defaultSettings());
  });
  it("keeps valid fields and repairs the rest field by field", () => {
    const parsed = parseSettings({
      alwaysBlock: false,
      blockList: [
        { id: "a1", kind: "domain", value: "WWW.Reddit.com" },
        { id: "a2", value: "reddit.com" }, // duplicate
        { id: "<script>", value: "x.com" }, // bad id → regenerated
        { value: "not valid!!" },
        "string",
        null,
      ],
      schedules: [
        {
          name: "  Work\u0000 ",
          days: [1, 1, 9, -1, "2", 3],
          start: 99999,
          end: -5,
          list: "nope",
        },
        { id: "dup", name: "A" },
        { id: "dup", name: "B" },
        "junk",
      ],
      timer: {
        focusMinutes: 0,
        breakMinutes: 1e9,
        rounds: "4",
        list: "allow",
        autoStart: "yes",
      },
      friction: { waitSeconds: -10, phrase: "   ", unblockMinutes: 30 },
      showQuote: "no",
    });
    expect(parsed.alwaysBlock).toBe(false);
    expect(parsed.blockList.map((e) => e.value)).toEqual([
      "reddit.com",
      "x.com",
    ]);
    expect(parsed.blockList[0]!.id).toBe("a1");
    expect(parsed.blockList[1]!.id).not.toBe("<script>");
    expect(parsed.schedules[0]).toMatchObject({
      name: "Work",
      days: [1, 3],
      start: 1439,
      end: 0,
      list: "block",
    });
    expect(new Set(parsed.schedules.map((s) => s.id)).size).toBe(3);
    expect(parsed.timer).toMatchObject({
      focusMinutes: 1,
      breakMinutes: 120,
      rounds: 4,
      list: "allow",
      autoStart: true,
    });
    expect(parsed.friction).toMatchObject({
      waitSeconds: 0,
      unblockMinutes: 30,
    });
    expect(parsed.friction.phrase.length).toBeGreaterThan(5);
    expect(parsed.showQuote).toBe(true);
  });
  it("caps list size", () => {
    const huge = Array.from({ length: MAX_LIST_ENTRIES + 50 }, (_, i) => ({
      value: `s${i}.com`,
    }));
    expect(parseSettings({ blockList: huge }).blockList).toHaveLength(
      MAX_LIST_ENTRIES,
    );
  });
  it("is not fooled by prototype keys", () => {
    const parsed = parseSettings(
      JSON.parse(
        '{"__proto__": {"alwaysBlock": false}, "timer": {"__proto__": {"rounds": 9}}}',
      ),
    );
    expect(parsed.alwaysBlock).toBe(true);
    expect(parsed.timer.rounds).toBe(4);
  });
  it("applies a partial patch and re-validates", () => {
    const next = applyPatch(defaultSettings(), {
      timer: { focusMinutes: 50 },
      friction: { requirePhrase: true },
      schedules: [{ name: "Eve" }],
    });
    expect(next.timer.focusMinutes).toBe(50);
    expect(next.timer.breakMinutes).toBe(5);
    expect(next.friction.requirePhrase).toBe(true);
    expect(next.schedules[0]!.name).toBe("Eve");
    expect(applyPatch(defaultSettings(), { timer: "junk" }).timer).toEqual(
      defaultSettings().timer,
    );
  });
  it("cleans text", () => {
    expect(cleanText("a b\nc", 10)).toBe("a b c");
    expect(cleanText(5, 10)).toBe("");
    expect(cleanText("x".repeat(20), 5)).toBe("xxxxx");
  });
});

describe("stats", () => {
  it("aggregates focus time and blocks per local day", () => {
    let stats = emptyStats();
    stats = addFocus(stats, T0, 25 * 60_000, true);
    stats = addFocus(stats, T0 + 1000, 10 * 60_000, false);
    stats = addBlock(stats, T0, "reddit.com");
    stats = addBlock(stats, T0, "reddit.com");
    stats = addBlock(stats, T0 - DAY, "x.com");
    expect(stats.days[dayKey(T0)]).toEqual({
      focusSessions: 1,
      focusMs: 35 * 60_000,
      blocks: { "reddit.com": 2 },
    });
    const week = series(stats, T0, 7);
    expect(week).toHaveLength(7);
    expect(week.at(-1)).toMatchObject({
      focusMinutes: 35,
      focusSessions: 1,
      blocks: 2,
    });
    expect(week.at(-2)).toMatchObject({ blocks: 1 });
    expect(totals(stats, T0, 7)).toEqual({
      focusMinutes: 35,
      focusSessions: 1,
      blocks: 3,
      topSites: [
        { host: "reddit.com", count: 2 },
        { host: "x.com", count: 1 },
      ],
    });
  });
  it("bounds days and sites", () => {
    let stats = emptyStats();
    for (let i = 0; i < MAX_DAYS + 10; i++)
      stats = addFocus(stats, T0 - i * DAY, 60_000, true);
    expect(Object.keys(stats.days)).toHaveLength(MAX_DAYS);
    expect(stats.days[dayKey(T0)]).toBeDefined();
    let sites = emptyStats();
    for (let i = 0; i < MAX_SITES_PER_DAY + 20; i++)
      sites = addBlock(sites, T0, `s${i}.com`);
    expect(Object.keys(sites.days[dayKey(T0)]!.blocks)).toHaveLength(
      MAX_SITES_PER_DAY,
    );
  });
  it("parses hostile stored stats safely", () => {
    const parsed = parseStats({
      days: {
        "2026-12-14": {
          focusSessions: -3,
          focusMs: "lots",
          blocks: { "reddit.com": 4, "<b>": 9, __proto__: 1, "x.com": -1 },
        },
        "not-a-day": { focusSessions: 5 },
        "2026-12-13": "junk",
      },
    });
    expect(parsed.days).toEqual({
      "2026-12-14": {
        focusSessions: 0,
        focusMs: 0,
        blocks: { "reddit.com": 4 },
      },
    });
    expect(parseStats(null)).toEqual(emptyStats());
    expect(addBlock(emptyStats(), T0, "BAD HOST")).toEqual(emptyStats());
  });
});

describe("import and export", () => {
  it("reads plain text with comments, keywords and invalid lines", () => {
    const result = parseImport(
      "# my list\nreddit.com\nwww.reddit.com  # dup\n\nkeyword:casino\nnot valid!!\nyoutube.com/shorts\r\n",
    );
    expect(result.entries).toEqual([
      { kind: "domain", value: "reddit.com" },
      { kind: "keyword", value: "casino" },
      { kind: "path", value: "youtube.com/shorts" },
    ]);
    expect(result.duplicates).toBe(1);
    expect(result.issues).toEqual([
      { line: 6, text: "not valid!!", error: expect.any(String) },
    ]);
  });
  it("reads our JSON format and plain JSON arrays", () => {
    const entries = [
      { id: "a", kind: "domain" as const, value: "a.com", addedAt: 0 },
      { id: "b", kind: "keyword" as const, value: "poker", addedAt: 0 },
    ];
    const json = exportJson("block", entries, T0);
    expect(parseImport(json).entries).toEqual([
      { kind: "domain", value: "a.com" },
      { kind: "keyword", value: "poker" },
    ]);
    expect(
      parseImport('["x.com", 5, {"value": "y.com"}]').entries.map(
        (e) => e.value,
      ),
    ).toEqual(["x.com", "y.com"]);
    expect(parseImport(exportText("block", entries)).entries).toHaveLength(2);
  });
  it("reports clear errors for empty, oversized and broken files", () => {
    expect(parseImport("").error).toMatch(/empty/);
    expect(parseImport("{broken").error).toMatch(/JSON/);
    expect(parseImport('{"foo": 1}').error).toMatch(/No list/);
    expect(parseImport("a.com", MAX_IMPORT_BYTES + 1).error).toMatch(/2 MB/);
  });
  it("caps the number of lines read", () => {
    const text = Array.from(
      { length: MAX_LIST_ENTRIES + 5 },
      (_, i) => `s${i}.com`,
    ).join("\n");
    const result = parseImport(text);
    expect(result.entries).toHaveLength(MAX_LIST_ENTRIES);
    expect(result.truncated).toBe(5);
  });
  it("merges without duplicates or replaces", () => {
    const list = [
      { id: "a", kind: "domain" as const, value: "a.com", addedAt: 0 },
    ];
    const merged = mergeEntries(
      list,
      [
        { kind: "domain", value: "a.com" },
        { kind: "domain", value: "b.com" },
      ],
      "merge",
      T0,
    );
    expect(merged.added).toBe(1);
    expect(merged.list.map((e) => e.value)).toEqual(["a.com", "b.com"]);
    expect(
      mergeEntries(
        list,
        [{ kind: "domain", value: "c.com" }],
        "replace",
        T0,
      ).list.map((e) => e.value),
    ).toEqual(["c.com"]);
  });
});

describe("messages", () => {
  it("accepts well-formed requests", () => {
    expect(parseRequest({ type: "timer", action: "start" })).toEqual({
      type: "timer",
      action: "start",
    });
    expect(
      parseRequest({ type: "addEntry", list: "block", input: "x.com" }),
    ).toMatchObject({ type: "addEntry" });
    expect(
      parseRequest({ type: "updateSettings", patch: { timer: {} } }),
    ).toMatchObject({ type: "updateSettings" });
    expect(parseRequest({ type: "clearStats" })).toEqual({
      type: "clearStats",
    });
  });
  it("rejects malformed and hostile requests", () => {
    for (const raw of [
      null,
      "timer",
      [],
      { type: "timer", action: "explode" },
      { type: "addEntry", list: "other", input: "x.com" },
      { type: "addEntry", list: "block", input: "x".repeat(10_000) },
      { type: "addEntry", list: "block", input: "x.com", kind: "regex" },
      { type: "removeEntry", list: "block", id: "../../x" },
      { type: "updateSettings", patch: { password: "x" } },
      { type: "updateSettings", patch: {} },
      { type: "updateSettings", patch: [] },
      { type: "confirmUnblock", token: "<x>", phrase: "" },
      { type: "eval", code: "1" },
    ])
      expect(parseRequest(raw), JSON.stringify(raw)?.slice(0, 60)).toBeNull();
  });
  it("trusts only this extension's pages", () => {
    const origin = "chrome-extension://abc/";
    expect(
      isTrustedSender(
        { id: "abc", url: "chrome-extension://abc/popup.html" },
        "abc",
        origin,
      ),
    ).toBe(true);
    expect(
      isTrustedSender({ id: "abc", url: "https://evil.com/" }, "abc", origin),
    ).toBe(false);
    expect(
      isTrustedSender(
        { id: "other", url: "chrome-extension://other/x.html" },
        "abc",
        origin,
      ),
    ).toBe(false);
    expect(isTrustedSender({ id: "abc" }, "abc", origin)).toBe(false);
    expect(
      isTrustedSender(
        { id: "abc", url: "chrome-extension://abcd/x.html" },
        "abc",
        origin,
      ),
    ).toBe(false);
  });
  it("matches the friction phrase loosely on case and spacing only", () => {
    expect(phraseMatches("  i AM choosing   this ", "I am choosing this")).toBe(
      true,
    );
    expect(phraseMatches("I am choosing", "I am choosing this")).toBe(false);
    expect(phraseMatches("", "")).toBe(false);
  });
});

describe("password", () => {
  it("hashes with a salt and verifies", async () => {
    const record = await hashPassword("hunter22", 10_000);
    expect(record.hash).not.toContain("hunter22");
    const again = await hashPassword("hunter22", 10_000);
    expect(again.salt).not.toBe(record.salt);
    expect(await verifyPassword("hunter22", record)).toBe(true);
    expect(await verifyPassword("hunter23", record)).toBe(false);
    expect(await verifyPassword(5, record)).toBe(false);
    expect(parsePasswordRecord(JSON.parse(JSON.stringify(record)))).toEqual(
      record,
    );
  });
  it("validates passwords and stored records", () => {
    expect(validatePassword("abc")).toMatch(/at least/);
    expect(validatePassword("abcd")).toBeNull();
    expect(validatePassword("x".repeat(200))).toMatch(/at most/);
    for (const raw of [
      null,
      {},
      { algorithm: "MD5" },
      {
        algorithm: "PBKDF2-SHA-256",
        iterations: 1,
        salt: "AAAA",
        hash: "AAAA",
      },
    ])
      expect(parsePasswordRecord(raw)).toBeNull();
  });
});

describe("content and formatting", () => {
  it("ships valid preset lists and quotes", () => {
    for (const preset of PRESETS)
      for (const site of preset.sites)
        expect(parseEntry(site, "domain"), site).toMatchObject({
          ok: true,
          value: site,
        });
    expect(QUOTES.length).toBeGreaterThan(5);
    expect(QUOTES).toContain(quoteFor(T0));
    expect(quoteFor(T0)).toBe(quoteFor(T0 + 1000));
  });
  it("formats times", () => {
    expect(formatCountdown(25 * 60_000)).toBe("25:00");
    expect(formatCountdown(61_500)).toBe("1:02");
    expect(formatCountdown(3_723_000)).toBe("1:02:03");
    expect(formatCountdown(-5)).toBe("0:00");
    expect(badgeText(24 * 60_000 + 1)).toBe("25m");
    expect(badgeText(1000)).toBe("1m");
    expect(badgeText(0)).toBe("");
    expect(badgeText(150 * 60_000)).toBe("2h");
    expect(formatMinutes(125)).toBe("2 h 5 min");
    expect(formatLeft(30_000)).toBe("less than a minute left");
    expect(formatLeft(18 * 60_000)).toBe("18 min left");
  });
});
