/**
 * Decides what is blocked at a moment in time, and why. Inputs are plain
 * stored state plus `now`; the service worker turns the result into
 * declarativeNetRequest rules (dnr.ts) and the blocked page uses findBlock()
 * to explain itself.
 */
import {
  findMatch,
  hostMatches,
  normalizeHost,
  parseWebUrl,
  type ListEntry,
} from "./patterns";
import { activeUntil, nextBoundary } from "./schedule";
import type { ListName, Settings } from "./settings";
import { inFocus, type TimerState } from "./timer";

export type Source =
  | { kind: "always"; list: "block" }
  | {
      kind: "schedule";
      id: string;
      name: string;
      list: ListName;
      until: number | null;
    }
  | {
      kind: "focus";
      list: ListName;
      until: number | null;
      round: number;
      rounds: number;
    };

export type Mode = "off" | "block" | "allow";

export interface Policy {
  /** "allow" = only the allow list is reachable; "block" = the block list is blocked. */
  mode: Mode;
  sources: Source[];
}

export interface Unblock {
  host: string;
  until: number;
}

export const MAX_UNBLOCKS = 50;

export function computePolicy(
  settings: Settings,
  timer: TimerState,
  now: number,
): Policy {
  const sources: Source[] = [];
  if (inFocus(timer) && timer.plan)
    sources.push({
      kind: "focus",
      list: timer.plan.list,
      until: timer.status === "running" ? timer.endsAt : null,
      round: timer.round,
      rounds: timer.plan.rounds,
    });
  for (const schedule of settings.schedules) {
    const until = activeUntil(schedule, now);
    if (until !== null)
      sources.push({
        kind: "schedule",
        id: schedule.id,
        name: schedule.name,
        list: schedule.list,
        until,
      });
  }
  if (settings.alwaysBlock) sources.push({ kind: "always", list: "block" });

  // The allow list is the stricter mode, so it wins when sources disagree.
  const mode: Mode = sources.some((s) => s.list === "allow")
    ? "allow"
    : sources.length > 0
      ? "block"
      : "off";
  return { mode, sources };
}

/** Sources that put the policy in its current mode, strictest first. */
export function governingSources(policy: Policy): Source[] {
  if (policy.mode === "off") return [];
  return policy.sources.filter((s) => s.list === policy.mode);
}

/** When the current mode can next change on its own (latest of governing sources), or null. */
export function modeUntil(policy: Policy): number | null {
  const governing = governingSources(policy);
  if (governing.some((s) => s.kind === "always" || s.until === null))
    return null;
  let latest: number | null = null;
  for (const source of governing)
    if (source.kind !== "always" && source.until !== null)
      latest = latest === null ? source.until : Math.max(latest, source.until);
  return latest;
}

export function activeUnblocks(
  unblocks: readonly Unblock[],
  now: number,
): Unblock[] {
  return unblocks.filter((u) => u.until > now).slice(-MAX_UNBLOCKS);
}

export function parseUnblocks(raw: unknown, now: number): Unblock[] {
  if (!Array.isArray(raw)) return [];
  const out: Unblock[] = [];
  for (const item of raw.slice(-MAX_UNBLOCKS * 2)) {
    if (typeof item !== "object" || item === null) continue;
    const { host, until } = item as Record<string, unknown>;
    if (typeof host !== "string" || typeof until !== "number") continue;
    const normalized = normalizeHost(host);
    // Never longer than the largest allowed unblock (2 hours).
    if (!normalized || until <= now || until > now + 2 * 3_600_000) continue;
    out.push({ host: normalized, until });
  }
  return activeUnblocks(out, now);
}

export function addUnblock(
  unblocks: readonly Unblock[],
  host: string,
  until: number,
  now: number,
): Unblock[] {
  return activeUnblocks(
    [...unblocks.filter((u) => u.host !== host), { host, until }],
    now,
  );
}

export type BlockReason =
  | { kind: "entry"; list: "block"; entry: ListEntry }
  | { kind: "notAllowed"; list: "allow" };

export interface BlockInfo {
  url: string;
  host: string;
  reason: BlockReason;
  sources: Source[];
  /** When this block ends by itself, or null if it doesn't. */
  until: number | null;
}

/** Is `url` blocked under `policy`? Returns the reason, or null. */
export function findBlock(
  url: string,
  settings: Settings,
  policy: Policy,
  unblocks: readonly Unblock[],
  now: number,
): BlockInfo | null {
  if (policy.mode === "off") return null;
  const parsed = parseWebUrl(url);
  if (!parsed) return null;
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (activeUnblocks(unblocks, now).some((u) => hostMatches(host, u.host)))
    return null;
  const display = normalizeHost(host) ?? host;
  const sources = governingSources(policy);
  const until = modeUntil(policy);
  if (policy.mode === "allow") {
    if (findMatch(settings.allowList, parsed)) return null;
    return {
      url,
      host: display,
      reason: { kind: "notAllowed", list: "allow" },
      sources,
      until,
    };
  }
  const entry = findMatch(settings.blockList, parsed);
  if (!entry) return null;
  return {
    url,
    host: display,
    reason: { kind: "entry", list: "block", entry },
    sources,
    until,
  };
}

/**
 * The next moment the policy or rules may change by themselves: a timer
 * phase end, a schedule boundary or an unblock expiring.
 */
export function nextWake(
  settings: Settings,
  timer: TimerState,
  unblocks: readonly Unblock[],
  now: number,
): number | null {
  const times: number[] = [];
  if (timer.status === "running" && timer.endsAt !== null)
    times.push(timer.endsAt);
  const boundary = nextBoundary(settings.schedules, now);
  if (boundary !== null) times.push(boundary);
  for (const u of activeUnblocks(unblocks, now)) times.push(u.until);
  const future = times.filter((t) => t > now);
  return future.length ? Math.min(...future) : null;
}

export function describeSource(source: Source): string {
  if (source.kind === "always") return "Block list (always on)";
  if (source.kind === "schedule") return `Schedule “${source.name}”`;
  return `Focus session, round ${source.round} of ${source.rounds}`;
}
