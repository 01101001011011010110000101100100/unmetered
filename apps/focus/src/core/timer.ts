/**
 * Focus timer as a pure state machine. The service worker stores TimerState
 * and calls these functions with the current time; nothing depends on
 * in-memory timers, so suspension or a browser restart only means `advance`
 * runs later and catches up.
 */
import { clampInt, LIMITS, type ListName, type TimerConfig } from "./settings";

export type Phase = "focus" | "break" | "longBreak";
/**
 * idle: no session. running: phase counting down. paused: counting stopped.
 * waiting: the previous phase ended; the next one starts when the user says so.
 */
export type TimerStatus = "idle" | "running" | "paused" | "waiting";

export interface TimerPlan {
  focusMs: number;
  breakMs: number;
  longBreakMs: number;
  longBreakEvery: number;
  rounds: number;
  list: ListName;
  autoStart: boolean;
}

export interface TimerState {
  status: TimerStatus;
  phase: Phase;
  /** 1-based focus round. During a break: the round just finished. */
  round: number;
  /** When the running phase ends. */
  endsAt: number | null;
  /** Time left in the phase while paused or waiting. */
  remainingMs: number;
  /** Full length of the current phase. */
  durationMs: number;
  /** The session's settings, fixed when it starts. */
  plan: TimerPlan | null;
}

export type TimerEvent =
  | {
      type: "phaseEnded";
      phase: Phase;
      round: number;
      at: number;
      skipped: boolean;
    }
  | { type: "focusTime"; ms: number; at: number; completed: boolean }
  | { type: "sessionEnded"; at: number; completed: boolean };

export interface Transition {
  state: TimerState;
  events: TimerEvent[];
}

export const IDLE: TimerState = {
  status: "idle",
  phase: "focus",
  round: 0,
  endsAt: null,
  remainingMs: 0,
  durationMs: 0,
  plan: null,
};

const MINUTE = 60_000;

export function planFrom(config: TimerConfig): TimerPlan {
  return {
    focusMs: config.focusMinutes * MINUTE,
    breakMs: config.breakMinutes * MINUTE,
    longBreakMs: config.longBreakMinutes * MINUTE,
    longBreakEvery: config.longBreakEvery,
    rounds: config.rounds,
    list: config.list,
    autoStart: config.autoStart,
  };
}

function phaseLength(plan: TimerPlan, phase: Phase) {
  return phase === "focus"
    ? plan.focusMs
    : phase === "longBreak"
      ? plan.longBreakMs
      : plan.breakMs;
}

/** What comes after `phase` in `round`, or null when the session is over. */
export function nextPhase(
  plan: TimerPlan,
  phase: Phase,
  round: number,
): { phase: Phase; round: number } | null {
  if (phase !== "focus") return { phase: "focus", round: round + 1 };
  if (round >= plan.rounds) return null;
  const long = plan.longBreakEvery > 0 && round % plan.longBreakEvery === 0;
  return { phase: long ? "longBreak" : "break", round };
}

export function start(config: TimerConfig, now: number): Transition {
  const plan = planFrom(config);
  return {
    state: {
      status: "running",
      phase: "focus",
      round: 1,
      endsAt: now + plan.focusMs,
      remainingMs: plan.focusMs,
      durationMs: plan.focusMs,
      plan,
    },
    events: [],
  };
}

/** Time left in the current phase at `now`. */
export function remaining(state: TimerState, now: number): number {
  if (state.status === "running" && state.endsAt !== null)
    return Math.max(0, state.endsAt - now);
  return state.status === "idle" ? 0 : state.remainingMs;
}

/** Is a focus phase in progress (running or paused)? Blocking applies then. */
export function inFocus(state: TimerState): boolean {
  return (
    state.phase === "focus" &&
    (state.status === "running" || state.status === "paused")
  );
}

function focusSpent(state: TimerState, now: number): number {
  if (state.phase !== "focus") return 0;
  return Math.max(0, state.durationMs - remaining(state, now));
}

/**
 * Ends the current phase at `at` and moves on. With autoStart the next phase
 * runs from `at`; otherwise it waits for the user.
 */
function endPhase(state: TimerState, at: number, skipped: boolean): Transition {
  const plan = state.plan;
  if (!plan) return { state: IDLE, events: [] };
  const events: TimerEvent[] = [
    { type: "phaseEnded", phase: state.phase, round: state.round, at, skipped },
  ];
  if (state.phase === "focus") {
    const ms = skipped ? focusSpent(state, at) : state.durationMs;
    if (ms > 0) events.push({ type: "focusTime", ms, at, completed: !skipped });
  }
  const next = nextPhase(plan, state.phase, state.round);
  if (!next) {
    events.push({ type: "sessionEnded", at, completed: true });
    return { state: IDLE, events };
  }
  const duration = phaseLength(plan, next.phase);
  const auto = plan.autoStart;
  return {
    state: {
      status: auto ? "running" : "waiting",
      phase: next.phase,
      round: next.round,
      endsAt: auto ? at + duration : null,
      remainingMs: duration,
      durationMs: duration,
      plan,
    },
    events,
  };
}

/**
 * Catches up to `now`: ends every phase whose end time has passed. After a
 * long suspension or a restart with autoStart on, several phases may end at
 * once; each ends at its own scheduled time. Bounded by the number of phases
 * a session can have.
 */
export function advance(state: TimerState, now: number): Transition {
  let current = state;
  const events: TimerEvent[] = [];
  for (let i = 0; i < LIMITS.rounds[1] * 2 + 2; i++) {
    if (current.status !== "running" || current.endsAt === null) break;
    if (current.endsAt > now) break;
    const step = endPhase(current, current.endsAt, false);
    events.push(...step.events);
    current = step.state;
  }
  return { state: current, events };
}

export function pause(state: TimerState, now: number): Transition {
  const caught = advance(state, now);
  if (caught.state.status !== "running") return caught;
  return {
    state: {
      ...caught.state,
      status: "paused",
      remainingMs: remaining(caught.state, now),
      endsAt: null,
    },
    events: caught.events,
  };
}

export function resume(state: TimerState, now: number): Transition {
  if (state.status !== "paused" && state.status !== "waiting")
    return { state, events: [] };
  return {
    state: { ...state, status: "running", endsAt: now + state.remainingMs },
    events: [],
  };
}

/** Ends the current phase now (credits focus time spent so far). */
export function skip(state: TimerState, now: number): Transition {
  const caught = advance(state, now);
  if (caught.state.status === "idle") return caught;
  const step = endPhase(caught.state, now, true);
  return { state: step.state, events: [...caught.events, ...step.events] };
}

/** Stops the session; focus time spent so far still counts. */
export function stop(state: TimerState, now: number): Transition {
  const caught = advance(state, now);
  if (caught.state.status === "idle") return caught;
  const events = [...caught.events];
  const ms = focusSpent(caught.state, now);
  if (ms > 0) events.push({ type: "focusTime", ms, at: now, completed: false });
  events.push({ type: "sessionEnded", at: now, completed: false });
  return { state: IDLE, events };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const MAX_MS = 24 * 60 * MINUTE;
const ms = (value: unknown) =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= MAX_MS
    ? Math.round(value)
    : null;

/** Validates stored timer state; anything inconsistent becomes idle. */
export function parseTimerState(raw: unknown, now?: number): TimerState {
  if (!isRecord(raw)) return IDLE;
  const status = raw.status;
  if (status !== "running" && status !== "paused" && status !== "waiting")
    return IDLE;
  const phase = raw.phase;
  if (phase !== "focus" && phase !== "break" && phase !== "longBreak")
    return IDLE;
  const p = raw.plan;
  if (!isRecord(p)) return IDLE;
  const focusMs = ms(p.focusMs);
  const breakMs = ms(p.breakMs);
  const longBreakMs = ms(p.longBreakMs);
  if (!focusMs || !breakMs || !longBreakMs) return IDLE;
  const plan: TimerPlan = {
    focusMs,
    breakMs,
    longBreakMs,
    longBreakEvery: clampInt(p.longBreakEvery, LIMITS.longBreakEvery, 0),
    rounds: clampInt(p.rounds, LIMITS.rounds, 1),
    list: p.list === "allow" ? "allow" : "block",
    autoStart: p.autoStart === true,
  };
  const round = clampInt(raw.round, [1, plan.rounds], 1);
  const durationMs = ms(raw.durationMs) ?? phaseLength(plan, phase);
  const remainingMs = Math.min(ms(raw.remainingMs) ?? durationMs, durationMs);
  const endsAt =
    typeof raw.endsAt === "number" &&
    Number.isFinite(raw.endsAt) &&
    raw.endsAt > 0
      ? raw.endsAt
      : null;
  if (status === "running" && endsAt === null) return IDLE;
  // A running phase can never end later than its full length from now.
  const latest = now === undefined ? Infinity : now + durationMs;
  return {
    status,
    phase,
    round,
    endsAt:
      status === "running" && endsAt !== null ? Math.min(endsAt, latest) : null,
    remainingMs,
    durationMs,
    plan,
  };
}

export function phaseLabel(phase: Phase): string {
  return phase === "focus"
    ? "Focus"
    : phase === "longBreak"
      ? "Long break"
      : "Break";
}
