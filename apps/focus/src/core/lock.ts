/**
 * Friction rules: when changes that weaken blocking are allowed.
 *
 * "Weakening" means anything that could unblock a site sooner: removing a
 * block-list entry, adding to the allow list, editing schedules or friction,
 * turning "always block" off, pausing, skipping or stopping focus, and
 * temporary unblocks. Adding to the block list is always allowed.
 *
 * This is friction, not security: someone determined can always remove the
 * extension. The UI says so.
 */
import type { Policy } from "./policy";
import type { Friction } from "./settings";
import { inFocus, type TimerState } from "./timer";

export type LockReason = "focus" | "schedule" | "password";

export interface LockState {
  locked: boolean;
  reason: LockReason | null;
  /** When the lock lifts by itself (focus/schedule), if known. */
  until: number | null;
}

export const UNLOCKED: LockState = { locked: false, reason: null, until: null };

export function lockState(input: {
  friction: Friction;
  timer: TimerState;
  policy: Policy;
  hasPassword: boolean;
  /** Settings unlocked with the password until this time (session storage). */
  unlockedUntil: number;
  now: number;
}): LockState {
  const { friction, timer, policy, now } = input;
  if (friction.lockDuringFocus && inFocus(timer))
    return {
      locked: true,
      reason: "focus",
      until: timer.status === "running" ? timer.endsAt : null,
    };
  if (friction.lockDuringSchedules) {
    const schedules = policy.sources.filter((s) => s.kind === "schedule");
    if (schedules.length)
      return {
        locked: true,
        reason: "schedule",
        until: Math.max(
          ...schedules.map((s) => (s.kind === "schedule" ? (s.until ?? 0) : 0)),
        ),
      };
  }
  if (input.hasPassword && input.unlockedUntil <= now)
    return { locked: true, reason: "password", until: null };
  return UNLOCKED;
}

/** Temporary unblocks ignore the password (they have their own friction) but not session locks. */
export function canUnblock(friction: Friction, lock: LockState): boolean {
  return friction.allowUnblock && !(lock.locked && lock.reason !== "password");
}

export const UNLOCK_MS = 10 * 60_000;
