import { describe, expect, it } from "vitest";
import {
  displayHost,
  entryMatches,
  normalizeHost,
  parseEntry,
  type EntryKind,
} from "../src/core/patterns";

const ok = (input: string, kind?: EntryKind) => {
  const result = parseEntry(input, kind);
  if (!result.ok) throw new Error(`${input}: ${result.error}`);
  return { kind: result.kind, value: result.value };
};
const bad = (input: string, kind?: EntryKind) => {
  const result = parseEntry(input, kind);
  expect(result.ok, input).toBe(false);
};
const matches = (entry: string, url: string, kind?: EntryKind) =>
  entryMatches(ok(entry, kind), new URL(url));

describe("normalizeHost", () => {
  it("lowercases, strips www, trailing dot and port", () => {
    expect(normalizeHost("WWW.Example.COM")).toBe("example.com");
    expect(normalizeHost("example.com.")).toBe("example.com");
    expect(normalizeHost("example.com:8080")).toBe("example.com");
    expect(normalizeHost("www.co")).toBe("www.co"); // "www" is the name itself
  });
  it("converts internationalized names to punycode", () => {
    expect(normalizeHost("bücher.de")).toBe("xn--bcher-kva.de");
    expect(normalizeHost("例え.jp")).toBe("xn--r8jz45g.jp");
  });
  it("rejects junk", () => {
    for (const input of [
      "",
      " ",
      "com",
      "-bad-.com",
      "a..b",
      "exa mple.com",
      "[::1]",
      "x".repeat(300),
    ])
      expect(normalizeHost(input), input).toBeNull();
    expect(normalizeHost("localhost")).toBe("localhost");
    expect(normalizeHost("127.0.0.1")).toBe("127.0.0.1");
  });
});

describe("parseEntry", () => {
  it("detects domains from bare names and full URLs", () => {
    expect(ok("youtube.com")).toEqual({ kind: "domain", value: "youtube.com" });
    expect(ok("https://www.YouTube.com/")).toEqual({
      kind: "domain",
      value: "youtube.com",
    });
    expect(ok("*.reddit.com")).toEqual({ kind: "domain", value: "reddit.com" });
    expect(ok("http://news.example.org:8443")).toEqual({
      kind: "domain",
      value: "news.example.org",
    });
  });
  it("detects paths and keeps them as a prefix", () => {
    expect(ok("youtube.com/shorts")).toEqual({
      kind: "path",
      value: "youtube.com/shorts",
    });
    expect(ok("https://www.reddit.com/r/Funny/#top")).toEqual({
      kind: "path",
      value: "reddit.com/r/funny/",
    });
    expect(ok("example.com/a**b*")).toEqual({
      kind: "path",
      value: "example.com/a*b",
    });
    expect(ok("example.com/café")).toEqual({
      kind: "path",
      value: "example.com/caf%c3%a9",
    });
    expect(ok("example.com?q=1")).toEqual({
      kind: "path",
      value: "example.com/?q=1",
    });
  });
  it("treats single words as keywords", () => {
    expect(ok("Casino")).toEqual({ kind: "keyword", value: "casino" });
    expect(ok("live_scores")).toEqual({
      kind: "keyword",
      value: "live_scores",
    });
    bad("a");
    bad("two words");
    bad("naïve");
    bad("x".repeat(65));
  });
  it("honours a forced kind", () => {
    expect(ok("youtube.com/shorts", "domain")).toEqual({
      kind: "domain",
      value: "youtube.com",
    });
    expect(ok("poker", "keyword")).toEqual({ kind: "keyword", value: "poker" });
    bad("youtube.com", "path");
    bad("poker.com", "keyword");
  });
  it("rejects malformed and hostile input", () => {
    for (const input of [
      "",
      "   ",
      "javascript:alert(1)",
      "user@evil.com",
      "http://",
      "exa mple.com/x",
      "example.com/a|b",
      "example.com/a^b",
      "*",
      "*.com/x y",
      "x".repeat(600),
    ])
      bad(input);
  });
});

describe("entryMatches", () => {
  it("matches a domain and its subdomains only", () => {
    expect(matches("example.com", "https://example.com/")).toBe(true);
    expect(matches("example.com", "https://m.www.example.com/x")).toBe(true);
    expect(matches("example.com", "http://example.com:8080/")).toBe(true);
    expect(matches("example.com", "https://notexample.com/")).toBe(false);
    expect(matches("example.com", "https://example.com.evil.net/")).toBe(false);
    expect(matches("sub.example.com", "https://example.com/")).toBe(false);
  });
  it("matches IDN domains against punycode URLs", () => {
    expect(matches("bücher.de", "https://www.bücher.de/")).toBe(true);
  });
  it("matches path prefixes, case-insensitively, with wildcards", () => {
    expect(
      matches("youtube.com/shorts", "https://www.youtube.com/shorts/abc"),
    ).toBe(true);
    expect(matches("youtube.com/shorts", "https://youtube.com/SHORTS")).toBe(
      true,
    );
    expect(matches("youtube.com/shorts", "https://youtube.com/watch?v=1")).toBe(
      false,
    );
    expect(
      matches("youtube.com/shorts", "https://youtube.com/watch?next=/shorts"),
    ).toBe(false);
    expect(
      matches("example.com/r/*/new", "https://example.com/r/cats/new"),
    ).toBe(true);
    expect(
      matches("example.com/r/*/new", "https://example.com/r/cats/top"),
    ).toBe(false);
    // Explicit ports are not matched by path rules (mirrors "||host/path").
    expect(
      matches("youtube.com/shorts", "https://youtube.com:444/shorts"),
    ).toBe(false);
  });
  it("matches keywords anywhere in the address but not in the fragment", () => {
    expect(matches("casino", "https://best-CASINO.example/")).toBe(true);
    expect(matches("casino", "https://example.com/?q=casino")).toBe(true);
    expect(matches("casino", "https://example.com/#casino")).toBe(false);
  });
});

describe("displayHost", () => {
  it("returns a clean host for web URLs only", () => {
    expect(displayHost("https://www.example.com/a")).toBe("example.com");
    expect(displayHost("chrome://extensions")).toBeNull();
    expect(displayHost("file:///C:/x.html")).toBeNull();
    expect(displayHost("not a url")).toBeNull();
  });
});
