/**
 * Stored state and how it is read. The service worker is the only writer;
 * extension pages read the same keys to render and listen for changes.
 */
import { lockState, type LockState } from "./core/lock";
import { parsePasswordRecord, type PasswordRecord } from "./core/password";
import {
  computePolicy,
  parseUnblocks,
  type Policy,
  type Unblock,
} from "./core/policy";
import { parseSettings, type Settings } from "./core/settings";
import { emptyStats, parseStats, type Stats } from "./core/stats";
import { parseTimerState, type TimerState } from "./core/timer";

export const KEYS = {
  settings: "settings",
  timer: "timer",
  unblocks: "unblocks",
  stats: "stats",
  password: "password",
} as const;

export const SESSION_KEYS = {
  unlockedUntil: "unlockedUntil",
  pending: "pendingUnblock",
  failures: "passwordFailures",
  rulesInfo: "rulesInfo",
} as const;

export interface Snapshot {
  settings: Settings;
  timer: TimerState;
  unblocks: Unblock[];
  stats: Stats;
  password: PasswordRecord | null;
  unlockedUntil: number;
}

export interface RulesInfo {
  count: number;
  skipped: number;
  error: string | null;
}

export async function readSnapshot(
  now: number,
  withStats = true,
): Promise<Snapshot> {
  const keys: string[] = [
    KEYS.settings,
    KEYS.timer,
    KEYS.unblocks,
    KEYS.password,
  ];
  if (withStats) keys.push(KEYS.stats);
  const [local, session] = await Promise.all([
    browser.storage.local.get(keys),
    browser.storage.session
      .get(SESSION_KEYS.unlockedUntil)
      .catch(() => ({}) as Record<string, unknown>),
  ]);
  const unlocked = (session as Record<string, unknown>)[
    SESSION_KEYS.unlockedUntil
  ];
  return {
    settings: parseSettings(local[KEYS.settings]),
    timer: parseTimerState(local[KEYS.timer], now),
    unblocks: parseUnblocks(local[KEYS.unblocks], now),
    stats: withStats ? parseStats(local[KEYS.stats]) : emptyStats(),
    password: parsePasswordRecord(local[KEYS.password]),
    unlockedUntil: typeof unlocked === "number" ? unlocked : 0,
  };
}

export interface View {
  policy: Policy;
  lock: LockState;
}

export function derive(snapshot: Snapshot, now: number): View {
  const policy = computePolicy(snapshot.settings, snapshot.timer, now);
  return {
    policy,
    lock: lockState({
      friction: snapshot.settings.friction,
      timer: snapshot.timer,
      policy,
      hasPassword: snapshot.password !== null,
      unlockedUntil: snapshot.unlockedUntil,
      now,
    }),
  };
}

/**
 * Sends a request to the service worker. Errors become `{ ok: false }`. A
 * worker that is still starting can miss the first message, so a failed
 * connection is retried briefly.
 */
export async function send<T = Record<string, unknown>>(
  message: import("./core/messages").Request,
): Promise<import("./core/messages").Response<T>> {
  let lastError = "No response from the extension.";
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const response = await browser.runtime.sendMessage(message);
      if (response && typeof response === "object" && "ok" in response)
        return response as import("./core/messages").Response<T>;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      if (
        !/Receiving end does not exist|Could not establish connection/i.test(
          lastError,
        )
      )
        break;
    }
    await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
  }
  return { ok: false, error: lastError };
}
