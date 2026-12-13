/**
 * Site patterns: parsing what a person types into a list, and matching URLs.
 *
 * Three kinds of entry:
 * - domain  "example.com"         the domain and every subdomain
 * - path    "example.com/shorts"  pages under that path on the domain and its subdomains
 * - keyword "casino"              any web address that contains the word
 *
 * The matcher here mirrors the declarativeNetRequest rules compiled in dnr.ts,
 * so the blocked page can say which entry blocked a site.
 */

export type EntryKind = "domain" | "path" | "keyword";

export interface ListEntry {
  id: string;
  kind: EntryKind;
  /** Normalized: lowercase ASCII host (punycode), host + path, or keyword. */
  value: string;
  addedAt: number;
}

export type ParseResult =
  | { ok: true; kind: EntryKind; value: string }
  | { ok: false; error: string };

export const MAX_INPUT_LENGTH = 512;
const KEYWORD = /^[a-z0-9_-]{2,64}$/;
const HOST_LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

/** Lowercase, punycode, without "www.", a trailing dot or a port. */
export function normalizeHost(raw: string): string | null {
  let host = raw.trim().toLowerCase();
  if (!host || host.length > 253 + 4) return null;
  try {
    // The URL parser applies IDNA (punycode) and rejects invalid hosts.
    host = new URL(`http://${host}`).hostname;
  } catch {
    return null;
  }
  if (host.startsWith("[")) return null; // IPv6 literals are not supported
  host = host.replace(/\.$/, "");
  if (host.startsWith("www.") && host.split(".").length > 2)
    host = host.slice(4);
  const labels = host.split(".");
  if (labels.length === 1 && host !== "localhost") return null;
  if (!labels.every((label) => HOST_LABEL.test(label))) return null;
  return host;
}

/**
 * Turns user input into a list entry. `kind` forces a kind; otherwise it is
 * detected: a single word is a keyword, something with a path is a path rule,
 * anything else is a domain. Full URLs are accepted and reduced.
 */
export function parseEntry(input: string, kind?: EntryKind): ParseResult {
  const text = input.trim();
  if (!text) return { ok: false, error: "Enter a site or a keyword." };
  if (text.length > MAX_INPUT_LENGTH)
    return { ok: false, error: "That entry is too long." };

  if (kind === "keyword" || (!kind && !/[./:]/.test(text))) {
    const keyword = text.toLowerCase();
    if (!KEYWORD.test(keyword))
      return {
        ok: false,
        error:
          "Keywords use 2–64 letters (a–z), digits, hyphens or underscores.",
      };
    return { ok: true, kind: "keyword", value: keyword };
  }

  // Strip a scheme and a leading "*." wildcard; split host from path.
  let rest = text.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  rest = rest.replace(/^\*\./, "");
  const slash = rest.search(/[/?#]/);
  const hostPart = slash === -1 ? rest : rest.slice(0, slash);
  let pathPart = slash === -1 ? "" : rest.slice(slash);
  if (/[@\s*]/.test(hostPart))
    return { ok: false, error: "That doesn't look like a web address." };
  const host = normalizeHost(hostPart);
  if (!host)
    return { ok: false, error: "That doesn't look like a web address." };

  pathPart = pathPart.replace(/#.*$/, "");
  if (pathPart.startsWith("?")) pathPart = `/${pathPart}`;
  // A bare "/" or nothing is a domain rule.
  if (pathPart === "/" || pathPart === "") {
    if (kind === "path")
      return { ok: false, error: "Add a path after the domain, like /shorts." };
    return { ok: true, kind: "domain", value: host };
  }
  if (kind === "domain") return { ok: true, kind: "domain", value: host };
  const path = normalizePath(pathPart);
  if (!path)
    return { ok: false, error: "That path contains characters we can't use." };
  return { ok: true, kind: "path", value: `${host}${path}` };
}

/** Lowercases, percent-encodes non-ASCII, collapses wildcards. */
function normalizePath(path: string): string | null {
  let out = "";
  for (const char of path) {
    if (char === "|" || char === "^" || /\s/.test(char)) return null;
    out += char.charCodeAt(0) > 0x7e ? encodeURIComponent(char) : char;
  }
  out = out.toLowerCase().replace(/\*+/g, "*").replace(/\*$/, "");
  if (!out.startsWith("/")) out = `/${out}`;
  return out.length > 1 ? out : null;
}

/** http(s) URL → parsed URL, else null (we never block other schemes). */
export function parseWebUrl(url: string): URL | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed
      : null;
  } catch {
    return null;
  }
}

/** The host to show and count for a URL ("www." removed). */
export function displayHost(url: string): string | null {
  const parsed = parseWebUrl(url);
  if (!parsed) return null;
  return normalizeHost(parsed.hostname) ?? parsed.hostname;
}

export function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

const escapeRegex = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Does `entry` match this URL? Mirrors the DNR filter semantics. */
export function entryMatches(
  entry: Pick<ListEntry, "kind" | "value">,
  url: URL,
) {
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (entry.kind === "domain") return hostMatches(host, entry.value);
  // DNR matches the URL without the fragment, case-insensitively.
  const href = `${url.protocol}//${url.host}${url.pathname}${url.search}`;
  if (entry.kind === "keyword") return href.toLowerCase().includes(entry.value);
  const slash = entry.value.indexOf("/");
  const domain = entry.value.slice(0, slash);
  const path = entry.value.slice(slash);
  // "||domain/path": the path must follow the host directly (no port).
  if (url.port || !hostMatches(host, domain)) return false;
  const pattern = new RegExp(
    `^${path.split("*").map(escapeRegex).join(".*")}`,
    "i",
  );
  return pattern.test(`${url.pathname}${url.search}`);
}

export function findMatch<T extends Pick<ListEntry, "kind" | "value">>(
  entries: readonly T[],
  url: URL,
): T | undefined {
  return entries.find((entry) => entryMatches(entry, url));
}

/** Short human label for an entry. */
export function describeEntry(entry: Pick<ListEntry, "kind" | "value">) {
  if (entry.kind === "keyword") return `Addresses containing “${entry.value}”`;
  if (entry.kind === "path") return `${entry.value} and pages under it`;
  return `${entry.value} and its subdomains`;
}

export function entryKey(entry: Pick<ListEntry, "kind" | "value">) {
  return `${entry.kind}:${entry.value}`;
}
