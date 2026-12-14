/**
 * Service worker logic. Stateless between wake-ups: every entry point reads
 * stored state, decides with pure functions from src/core, writes back and
 * calls reconcile(), which is idempotent (same state → same rules, badge and
 * alarm; no update when nothing changed).
 */
import { recordSuccessfulUse } from "@unmetered/ui/support-state";
import { PRESETS } from "../core/content";
import { compileRules, sameRules } from "../core/dnr";
import { badgeText, formatLeft } from "../core/format";
import { canUnblock, UNLOCK_MS, type LockState } from "../core/lock";
import { phraseMatches, type Request, type Response } from "../core/messages";
import {
  hashPassword,
  validatePassword,
  verifyPassword,
} from "../core/password";
import {
  displayHost,
  entryKey,
  parseEntry,
  parseWebUrl,
} from "../core/patterns";
import {
  activeUnblocks,
  addUnblock,
  computePolicy,
  findBlock,
  nextWake,
  type Policy,
} from "../core/policy";
import { applyPatch, listKey, newId, type Settings } from "../core/settings";
import { addBlock, addFocus, emptyStats } from "../core/stats";
import { mergeEntries, parseImport } from "../core/transfer";
import * as T from "../core/timer";
import {
  derive,
  KEYS,
  readSnapshot,
  SESSION_KEYS,
  type RulesInfo,
  type Snapshot,
} from "../state";
import { playChime } from "./sound";

const ALARM = "tick";
const COLORS = { focus: "#A3E635", break: "#7DD3FC", paused: "#A1A1AA" };

// ---- serialization ------------------------------------------------------
// One mutation at a time, so concurrent messages and alarms never interleave
// a read-modify-write of storage.
let queue: Promise<unknown> = Promise.resolve();
export function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

// ---- reconcile ----------------------------------------------------------

/** Brings timer, stats, rules, badge and alarm in line with stored state. */
export function reconcile(): Promise<void> {
  return serial(() => reconcileNow(Date.now()));
}

async function reconcileNow(now: number): Promise<void> {
  const snapshot = await readSnapshot(now);
  const step = T.advance(snapshot.timer, now);
  await commitTimer(snapshot, step, now);
  const unblocks = activeUnblocks(snapshot.unblocks, now);
  if (unblocks.length !== snapshot.unblocks.length)
    await browser.storage.local.set({ [KEYS.unblocks]: unblocks });
  const policy = computePolicy(snapshot.settings, step.state, now);
  const changed = await applyRules(snapshot.settings, policy, unblocks);
  await updateBadge(step.state, now);
  await scheduleAlarm(snapshot.settings, step.state, unblocks, now);
  if (changed)
    await sweepTabs({ ...snapshot, timer: step.state, unblocks }, policy, now);
}

/** Saves a timer transition and turns its events into stats, notifications and sound. */
async function commitTimer(
  snapshot: Snapshot,
  step: T.Transition,
  now: number,
) {
  if (step.events.length === 0 && step.state === snapshot.timer) return;
  const writes: Record<string, unknown> = { [KEYS.timer]: step.state };
  if (snapshot.settings.recordStats) {
    let stats = snapshot.stats;
    for (const event of step.events)
      if (event.type === "focusTime")
        stats = addFocus(stats, event.at, event.ms, event.completed);
    if (stats !== snapshot.stats) writes[KEYS.stats] = stats;
  }
  await browser.storage.local.set(writes);
  // One announcement for the latest natural phase end (a catch-up after the
  // browser was closed may end several phases at once).
  const ended = step.events.filter(
    (e) => e.type === "phaseEnded" && !e.skipped,
  );
  // Each finished focus round counts toward the one-time support prompt.
  for (const event of ended)
    if (event.type === "phaseEnded" && event.phase === "focus")
      await recordSuccessfulUse();
  const last = ended.at(-1);
  const plan = snapshot.timer.plan;
  if (!last || !plan || now - last.at > 5 * 60_000) return;
  const config = snapshot.settings.timer;
  const sessionOver = step.events.some((e) => e.type === "sessionEnded");
  const title = sessionOver
    ? "Focus session complete"
    : last.type === "phaseEnded" && last.phase === "focus"
      ? "Focus round done. Time for a break"
      : "Break over. Back to focus";
  const message = sessionOver
    ? `You finished ${plan.rounds} focus ${plan.rounds === 1 ? "round" : "rounds"}.`
    : step.state.status === "waiting"
      ? "Open Unmetered Focus to start the next phase."
      : `${T.phaseLabel(step.state.phase)}: ${formatLeft(T.remaining(step.state, now))}.`;
  if (config.notify) {
    try {
      await browser.notifications.create("phase", {
        type: "basic",
        iconUrl: browser.runtime.getURL("/icon/128.png"),
        title,
        message,
        priority: 1,
      });
    } catch {
      // Notifications can be turned off for Chrome by the system.
    }
  }
  if (config.sound) await playChime().catch(() => undefined);
}

async function applyRules(
  settings: Settings,
  policy: Policy,
  unblocks: ReturnType<typeof activeUnblocks>,
) {
  const { rules, skipped } = compileRules(settings, policy, unblocks);
  const installed = await browser.declarativeNetRequest.getDynamicRules();
  let error: string | null = null;
  let changed = false;
  if (!sameRules(installed, rules)) {
    try {
      await browser.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: installed.map((rule) => rule.id),
        addRules: rules as Browser.declarativeNetRequest.Rule[],
      });
      changed = true;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
  const info: RulesInfo = { count: rules.length, skipped, error };
  await browser.storage.session
    .set({ [SESSION_KEYS.rulesInfo]: info })
    .catch(() => undefined);
  return changed;
}

async function updateBadge(timer: T.TimerState, now: number) {
  const action = browser.action;
  if (timer.status === "running" || timer.status === "paused") {
    const color =
      timer.status === "paused"
        ? COLORS.paused
        : timer.phase === "focus"
          ? COLORS.focus
          : COLORS.break;
    await action.setBadgeBackgroundColor({ color });
    await action.setBadgeTextColor?.({ color: "#101217" });
    await action.setBadgeText({ text: badgeText(T.remaining(timer, now)) });
    await action.setTitle({
      title: `Unmetered Focus: ${T.phaseLabel(timer.phase)}${timer.status === "paused" ? " (paused)" : ""}, ${formatLeft(T.remaining(timer, now))}`,
    });
  } else {
    await action.setBadgeText({ text: timer.status === "waiting" ? "•" : "" });
    if (timer.status === "waiting") {
      await action.setBadgeBackgroundColor({ color: COLORS.paused });
    }
    await action.setTitle({
      title:
        timer.status === "waiting"
          ? `Unmetered Focus: ${T.phaseLabel(timer.phase)} ready to start`
          : "Unmetered Focus",
    });
  }
}

async function scheduleAlarm(
  settings: Settings,
  timer: T.TimerState,
  unblocks: ReturnType<typeof activeUnblocks>,
  now: number,
) {
  const times: number[] = [];
  const wake = nextWake(settings, timer, unblocks, now);
  if (wake !== null) times.push(wake);
  // Badge shows whole minutes: wake when the displayed minute changes.
  if (timer.status === "running" && timer.endsAt !== null) {
    const left = timer.endsAt - now;
    const next = timer.endsAt - (Math.ceil(left / 60_000) - 1) * 60_000;
    times.push(next > now ? next : now + 60_000);
  }
  if (times.length === 0) {
    await browser.alarms.clear(ALARM);
    return;
  }
  // Chrome may fire up to a second late; a little slack avoids a wake just before the boundary.
  await browser.alarms.create(ALARM, {
    when: Math.max(now + 1_000, Math.min(...times) + 250),
  });
}

export const isTickAlarm = (name: string) => name === ALARM;

// ---- blocked page redirects --------------------------------------------

export function blockedPageUrl(url: string): string {
  return `${browser.runtime.getURL("/blocked.html")}#${new URLSearchParams({ u: url })}`;
}

const recent = new Map<number, { url: string; at: number }>();

/** If `url` is blocked, shows the blocked page in that tab and counts it. */
export async function redirectIfBlocked(
  tabId: number,
  url: string,
  count = true,
): Promise<boolean> {
  if (tabId < 0 || !parseWebUrl(url)) return false;
  const now = Date.now();
  const snapshot = await readSnapshot(now, false);
  const policy = computePolicy(snapshot.settings, snapshot.timer, now);
  const block = findBlock(
    url,
    snapshot.settings,
    policy,
    snapshot.unblocks,
    now,
  );
  if (!block) return false;
  // One navigation fires several events (error, commit). Redirecting twice is
  // harmless, so always redirect: a quick second visit must not be left on
  // Chrome's error page. Only the stats count is de-duplicated.
  const last = recent.get(tabId);
  const repeat = !!last && last.url === url && now - last.at < 1_500;
  recent.set(tabId, { url, at: now });
  if (recent.size > 200) recent.delete(recent.keys().next().value!);
  if ((await tabUrl(tabId))?.startsWith(blockedPageUrl(url))) return true;
  try {
    await browser.tabs.update(tabId, { url: blockedPageUrl(url) });
  } catch {
    return false; // the tab closed
  }
  // A distraction that was actually blocked counts toward the support prompt.
  if (count && !repeat) void recordSuccessfulUse();
  if (count && !repeat && snapshot.settings.recordStats)
    await serial(async () => {
      const fresh = await readSnapshot(Date.now());
      await browser.storage.local.set({
        [KEYS.stats]: addBlock(fresh.stats, now, block.host),
      });
    });
  return true;
}

/** Top-frame URL of a tab, via webNavigation (no "tabs" permission needed). */
async function tabUrl(tabId: number): Promise<string | null> {
  try {
    const frame = await browser.webNavigation.getFrame({ tabId, frameId: 0 });
    return frame?.url ?? null;
  } catch {
    return null;
  }
}

/** When blocking tightens, moves already-open tabs on blocked sites to the blocked page. */
async function sweepTabs(snapshot: Snapshot, policy: Policy, now: number) {
  if (policy.mode === "off") return;
  const tabs = await browser.tabs.query({});
  await Promise.all(
    tabs.map(async (tab) => {
      if (tab.id === undefined || tab.discarded) return;
      const url = await tabUrl(tab.id);
      if (
        !url ||
        !findBlock(url, snapshot.settings, policy, snapshot.unblocks, now)
      )
        return;
      await browser.tabs
        .update(tab.id, { url: blockedPageUrl(url) })
        .catch(() => undefined);
    }),
  );
}

// ---- messages -----------------------------------------------------------

const fail = (
  error: string,
  code: "locked" | "invalid" | "failed" = "invalid",
): Response => ({
  ok: false,
  error,
  code,
});

function lockedError(lock: LockState): Response {
  const why =
    lock.reason === "focus"
      ? "Settings are locked until this focus round ends."
      : lock.reason === "schedule"
        ? "Settings are locked while a schedule is active."
        : "Enter your password in Settings to make this change.";
  return fail(why, "locked");
}

/** Requests that can make blocking weaker (see core/lock.ts). */
function weakens(request: Request): boolean {
  switch (request.type) {
    case "timer":
      return ["pause", "skip", "stop"].includes(request.action);
    case "addEntry":
      return request.list === "allow";
    case "removeEntry":
    case "clearList":
      return request.list === "block";
    case "importList":
      return request.list === "allow" || request.mode === "replace";
    case "updateSettings":
      return true;
    default:
      return false;
  }
}

async function saveSettings(settings: Settings) {
  await browser.storage.local.set({ [KEYS.settings]: settings });
}

export function handle(request: Request): Promise<Response> {
  // Read-only and unblock requests run outside the queue where safe.
  if (request.type === "describeBlock") return describeBlock(request.url);
  if (request.type === "activeTab") return activeTab(request.windowId);
  if (request.type === "previewSound")
    return playChime().then(
      () => ({ ok: true }),
      () => fail("Sound could not be played.", "failed"),
    );
  return serial(() => mutate(request, Date.now())).then(async (response) => {
    await reconcile();
    return response;
  });
}

async function mutate(request: Request, now: number): Promise<Response> {
  const snapshot = await readSnapshot(now);
  const { lock } = derive(snapshot, now);
  if (lock.locked && weakens(request)) return lockedError(lock);
  const { settings } = snapshot;

  switch (request.type) {
    case "timer": {
      const fn = {
        start: T.start,
        pause: T.pause,
        resume: T.resume,
        skip: T.skip,
        stop: T.stop,
      }[request.action];
      const step =
        request.action === "start"
          ? snapshot.timer.status === "idle"
            ? T.start(settings.timer, now)
            : { state: snapshot.timer, events: [] }
          : (fn as (s: T.TimerState, n: number) => T.Transition)(
              snapshot.timer,
              now,
            );
      await commitTimer(snapshot, step, now);
      return { ok: true };
    }
    case "addEntry": {
      const parsed = parseEntry(request.input, request.kind);
      if (!parsed.ok) return fail(parsed.error);
      const key = listKey(request.list);
      const merged = mergeEntries(settings[key], [parsed], "merge", now);
      if (merged.skipped) return fail("This list is full (20,000 entries).");
      if (merged.added === 0)
        return { ok: true, added: 0, value: parsed.value };
      await saveSettings({ ...settings, [key]: merged.list });
      return { ok: true, added: 1, value: parsed.value, kind: parsed.kind };
    }
    case "removeEntry": {
      const key = listKey(request.list);
      await saveSettings({
        ...settings,
        [key]: settings[key].filter((e) => e.id !== request.id),
      });
      return { ok: true };
    }
    case "clearList":
      await saveSettings({ ...settings, [listKey(request.list)]: [] });
      return { ok: true };
    case "importList": {
      const parsed = parseImport(
        request.text,
        new TextEncoder().encode(request.text).length,
      );
      if (parsed.error) return fail(parsed.error);
      if (parsed.entries.length === 0)
        return fail(
          parsed.issues.length
            ? "No valid entries were found in the file."
            : "The file has no entries.",
        );
      const key = listKey(request.list);
      const merged = mergeEntries(
        settings[key],
        parsed.entries,
        request.mode,
        now,
      );
      await saveSettings({ ...settings, [key]: merged.list });
      return {
        ok: true,
        added: merged.added,
        invalid: parsed.issues.length,
        issues: parsed.issues.slice(0, 5),
        duplicates:
          parsed.duplicates +
          (parsed.entries.length - merged.added - merged.skipped),
        skipped: merged.skipped + parsed.truncated,
      };
    }
    case "addPreset": {
      const preset = PRESETS.find((p) => p.id === request.id);
      if (!preset) return fail("Unknown preset.");
      const entries = preset.sites.map((site) => ({
        kind: "domain" as const,
        value: site,
      }));
      const merged = mergeEntries(settings.blockList, entries, "merge", now);
      await saveSettings({ ...settings, blockList: merged.list });
      return { ok: true, added: merged.added };
    }
    case "updateSettings":
      await saveSettings(applyPatch(settings, request.patch));
      return { ok: true };
    case "beginUnblock":
      return beginUnblock(snapshot, lock, request.url, now);
    case "confirmUnblock":
      return confirmUnblock(snapshot, lock, request.token, request.phrase, now);
    case "blockActiveTab": {
      const tab = await currentTab(request.windowId);
      const host = tab?.url ? displayHost(tab.url) : null;
      if (!host) return fail("This page can't be blocked.");
      const merged = mergeEntries(
        settings.blockList,
        [{ kind: "domain", value: host }],
        "merge",
        now,
      );
      if (merged.added)
        await saveSettings({ ...settings, blockList: merged.list });
      return { ok: true, host, added: merged.added };
    }
    case "setPassword": {
      if (
        snapshot.password &&
        !(await checkPassword(snapshot, request.current, now))
      )
        return fail("The current password is wrong.");
      const problem = validatePassword(request.next);
      if (problem) return fail(problem);
      await browser.storage.local.set({
        [KEYS.password]: await hashPassword(request.next),
      });
      await browser.storage.session.set({
        [SESSION_KEYS.unlockedUntil]: now + UNLOCK_MS,
      });
      return { ok: true };
    }
    case "removePassword": {
      if (!snapshot.password) return { ok: true };
      if (!(await checkPassword(snapshot, request.current, now)))
        return fail("That password is wrong.");
      await browser.storage.local.remove(KEYS.password);
      return { ok: true };
    }
    case "unlock": {
      if (!snapshot.password) return { ok: true };
      if (!(await checkPassword(snapshot, request.password, now)))
        return fail("That password is wrong.");
      await browser.storage.session.set({
        [SESSION_KEYS.unlockedUntil]: now + UNLOCK_MS,
      });
      return { ok: true };
    }
    case "relock":
      await browser.storage.session.set({ [SESSION_KEYS.unlockedUntil]: 0 });
      return { ok: true };
    case "clearStats":
      await browser.storage.local.set({ [KEYS.stats]: emptyStats() });
      return { ok: true };
    default:
      return fail("Unsupported request.");
  }
}

/** Verifies a password with a short back-off after repeated failures. */
async function checkPassword(
  snapshot: Snapshot,
  password: string,
  now: number,
): Promise<boolean> {
  if (!snapshot.password) return true;
  const stored = await browser.storage.session.get(SESSION_KEYS.failures);
  const failures = (stored[SESSION_KEYS.failures] as
    | { count: number; at: number }
    | undefined) ?? { count: 0, at: 0 };
  if (failures.count >= 5 && now - failures.at < 30_000) return false;
  const ok = await verifyPassword(password, snapshot.password);
  await browser.storage.session.set({
    [SESSION_KEYS.failures]: ok
      ? { count: 0, at: 0 }
      : { count: failures.count + 1, at: now },
  });
  return ok;
}

async function describeBlock(url: string): Promise<Response> {
  const now = Date.now();
  const snapshot = await readSnapshot(now, false);
  const { policy, lock } = derive(snapshot, now);
  const block = findBlock(
    url,
    snapshot.settings,
    policy,
    snapshot.unblocks,
    now,
  );
  const f = snapshot.settings.friction;
  return {
    ok: true,
    block,
    friction: {
      canUnblock: canUnblock(f, lock),
      allowUnblock: f.allowUnblock,
      unblockMinutes: f.unblockMinutes,
      waitSeconds: f.waitSeconds,
      requirePhrase: f.requirePhrase,
      phrase: f.phrase,
    },
    lock,
    showQuote: snapshot.settings.showQuote,
  };
}

interface Pending {
  token: string;
  host: string;
  url: string;
  readyAt: number;
  expiresAt: number;
}

async function beginUnblock(
  snapshot: Snapshot,
  lock: LockState,
  url: string,
  now: number,
): Promise<Response> {
  const f = snapshot.settings.friction;
  if (!canUnblock(f, lock))
    return fail(
      f.allowUnblock
        ? "Unblocking is locked right now."
        : "Temporary unblocking is turned off.",
      "locked",
    );
  const { policy } = derive(snapshot, now);
  const block = findBlock(
    url,
    snapshot.settings,
    policy,
    snapshot.unblocks,
    now,
  );
  if (!block) return { ok: true, token: null, readyAt: now };
  const pending: Pending = {
    token: newId("u"),
    host: block.host,
    url,
    readyAt: now + f.waitSeconds * 1000,
    expiresAt: now + f.waitSeconds * 1000 + 10 * 60_000,
  };
  await browser.storage.session.set({ [SESSION_KEYS.pending]: pending });
  return { ok: true, token: pending.token, readyAt: pending.readyAt };
}

async function confirmUnblock(
  snapshot: Snapshot,
  lock: LockState,
  token: string,
  phrase: string,
  now: number,
): Promise<Response> {
  const f = snapshot.settings.friction;
  if (!canUnblock(f, lock))
    return fail("Unblocking is locked right now.", "locked");
  const stored = await browser.storage.session.get(SESSION_KEYS.pending);
  const pending = stored[SESSION_KEYS.pending] as Pending | undefined;
  if (!pending || pending.token !== token || now > pending.expiresAt)
    return fail("This unblock request expired. Start again.");
  if (now < pending.readyAt)
    return fail("Please wait until the countdown finishes.");
  if (f.requirePhrase && !phraseMatches(phrase, f.phrase))
    return fail("The phrase doesn't match.");
  const until = now + f.unblockMinutes * 60_000;
  await browser.storage.local.set({
    [KEYS.unblocks]: addUnblock(snapshot.unblocks, pending.host, until, now),
  });
  await browser.storage.session.remove(SESSION_KEYS.pending);
  return { ok: true, url: pending.url, until };
}

/** The active tab of the popup's window (or the last focused window). */
async function currentTab(
  windowId?: number,
): Promise<{ id: number; url: string | null } | null> {
  let [tab] =
    windowId === undefined
      ? []
      : await browser.tabs.query({ active: true, windowId });
  if (!tab)
    [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab?.id === undefined) return null;
  return { id: tab.id, url: await tabUrl(tab.id) };
}

async function activeTab(windowId?: number): Promise<Response> {
  const tab = await currentTab(windowId);
  const host = tab?.url ? displayHost(tab.url) : null;
  if (!tab || !host) return { ok: true, host: null, listed: false };
  const now = Date.now();
  const snapshot = await readSnapshot(now, false);
  const parsed = parseEntry(host, "domain");
  const listed =
    parsed.ok &&
    snapshot.settings.blockList.some((e) => entryKey(e) === entryKey(parsed));
  return { ok: true, host, listed };
}

/** Keyboard shortcut: start (or resume) focus, or stop the session if allowed. */
export async function toggleFocus(): Promise<void> {
  const now = Date.now();
  const snapshot = await readSnapshot(now, false);
  const status = T.advance(snapshot.timer, now).state.status;
  const action =
    status === "idle"
      ? "start"
      : status === "paused" || status === "waiting"
        ? "resume"
        : "stop";
  await handle({ type: "timer", action });
}

export { activeUnblocks };
