/**
 * Compiles the current policy into declarativeNetRequest dynamic rules.
 *
 * Only "block" and "allow" actions are used: with the declarativeNetRequest
 * permission they need no host permissions. Output is deterministic (same
 * input → same rules and ids), so the service worker can compare it with the
 * installed rules and skip no-op updates.
 *
 * Priorities: 1 block, 2 allow-list exceptions, 3 temporary unblocks.
 */
import type { ListEntry } from "./patterns";
import type { Policy, Unblock } from "./policy";
import type { Settings } from "./settings";

export type ResourceType = "main_frame" | "sub_frame";

export interface DnrRule {
  id: number;
  priority: number;
  action: { type: "block" | "allow" };
  condition: {
    requestDomains?: string[];
    urlFilter?: string;
    resourceTypes: ResourceType[];
  };
}

/** Chrome 121+: 30,000 dynamic rules (block/allow are "safe" rules). */
export const MAX_DYNAMIC_RULES = 30_000;
/** requestDomains has no documented size limit; chunks keep rules small. */
export const DOMAINS_PER_RULE = 1_000;

export interface CompileResult {
  rules: DnrRule[];
  /** Entries that could not be turned into rules because of the rule limit. */
  skipped: number;
}

const BLOCK_TYPES: ResourceType[] = ["main_frame", "sub_frame"];
const PAGE_TYPES: ResourceType[] = ["main_frame"];

/** The urlFilter for a path or keyword entry. */
export function urlFilterFor(entry: Pick<ListEntry, "kind" | "value">): string {
  // "||" anchors at the start of the host or of any subdomain.
  return entry.kind === "path" ? `||${entry.value}` : entry.value;
}

function compileEntries(
  entries: readonly ListEntry[],
  action: "block" | "allow",
  priority: number,
  resourceTypes: ResourceType[],
  push: (rule: Omit<DnrRule, "id">) => boolean,
): number {
  let skipped = 0;
  const domains = [
    ...new Set(entries.filter((e) => e.kind === "domain").map((e) => e.value)),
  ].sort();
  for (let i = 0; i < domains.length; i += DOMAINS_PER_RULE) {
    const chunk = domains.slice(i, i + DOMAINS_PER_RULE);
    if (
      !push({
        priority,
        action: { type: action },
        condition: { requestDomains: chunk, resourceTypes },
      })
    )
      skipped += chunk.length;
  }
  const filters = [
    ...new Set(entries.filter((e) => e.kind !== "domain").map(urlFilterFor)),
  ].sort();
  for (const urlFilter of filters)
    if (
      !push({
        priority,
        action: { type: action },
        condition: { urlFilter, resourceTypes },
      })
    )
      skipped++;
  return skipped;
}

export function compileRules(
  settings: Settings,
  policy: Policy,
  unblocks: readonly Unblock[],
  limit = MAX_DYNAMIC_RULES,
): CompileResult {
  const rules: DnrRule[] = [];
  const push = (rule: Omit<DnrRule, "id">) => {
    if (rules.length >= limit) return false;
    rules.push({ id: rules.length + 1, ...rule });
    return true;
  };
  let skipped = 0;
  if (policy.mode === "off") return { rules, skipped };

  // Unblocks first so they are never the ones dropped at the limit.
  const hosts = [...new Set(unblocks.map((u) => u.host))].sort();
  if (hosts.length)
    push({
      priority: 3,
      action: { type: "allow" },
      condition: { requestDomains: hosts, resourceTypes: BLOCK_TYPES },
    });

  if (policy.mode === "block") {
    skipped += compileEntries(
      settings.blockList,
      "block",
      1,
      BLOCK_TYPES,
      push,
    );
  } else {
    // Every page is blocked, except those on the allow list. Only top-level
    // pages: allowed sites keep their images, scripts and embedded frames.
    push({
      priority: 1,
      action: { type: "block" },
      condition: { resourceTypes: PAGE_TYPES },
    });
    skipped += compileEntries(settings.allowList, "allow", 2, PAGE_TYPES, push);
  }
  return { rules, skipped };
}

/** Stable comparison of rule sets (ids included). */
export function sameRules(
  a: readonly unknown[],
  b: readonly unknown[],
): boolean {
  if (a.length !== b.length) return false;
  const key = (rule: unknown) => JSON.stringify(sortKeys(projectRule(rule)));
  const left = a.map(key).sort();
  const right = b.map(key).sort();
  return left.every((value, i) => value === right[i]);
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .sort(([x], [y]) => (x < y ? -1 : 1))
        .map(([k, v]) => [k, sortKeys(v)]),
    );
  return value;
}

/** Keeps only the fields this extension sets, so rules read back from Chrome compare equal. */
export function projectRule(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const rule = raw as Record<string, unknown>;
  const action = (rule.action ?? {}) as Record<string, unknown>;
  const condition = (rule.condition ?? {}) as Record<string, unknown>;
  return {
    id: rule.id,
    priority: rule.priority,
    action: { type: action.type },
    condition: {
      requestDomains: condition.requestDomains,
      urlFilter: condition.urlFilter,
      resourceTypes: condition.resourceTypes,
    },
  };
}
