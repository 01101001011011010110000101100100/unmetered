import { describe, expect, it } from "vitest";
import { DEFAULT_TIMER, type TimerConfig } from "../src/core/settings";
import {
  advance,
  IDLE,
  inFocus,
  nextPhase,
  parseTimerState,
  pause,
  planFrom,
  remaining,
  resume,
  skip,
  start,
  stop,
} from "../src/core/timer";

const MIN = 60_000;
const config = (over: Partial<TimerConfig> = {}): TimerConfig => ({
  ...DEFAULT_TIMER,
  focusMinutes: 25,
  breakMinutes: 5,
  longBreakMinutes: 15,
  longBreakEvery: 2,
  rounds: 3,
  autoStart: true,
  ...over,
});
const T0 = 1_800_000_000_000;

describe("timer state machine", () => {
  it("starts a focus round", () => {
    const { state } = start(config(), T0);
    expect(state).toMatchObject({
      status: "running",
      phase: "focus",
      round: 1,
      endsAt: T0 + 25 * MIN,
    });
    expect(inFocus(state)).toBe(true);
    expect(remaining(state, T0 + 5 * MIN)).toBe(20 * MIN);
  });

  it("runs focus → break → focus → long break → focus → done with autoStart", () => {
    let state = start(config(), T0).state;
    const t1 = T0 + 25 * MIN;
    let step = advance(state, t1);
    expect(step.state).toMatchObject({
      phase: "break",
      round: 1,
      endsAt: t1 + 5 * MIN,
    });
    expect(step.events).toEqual([
      { type: "phaseEnded", phase: "focus", round: 1, at: t1, skipped: false },
      { type: "focusTime", ms: 25 * MIN, at: t1, completed: true },
    ]);
    state = step.state;
    step = advance(state, t1 + 5 * MIN);
    expect(step.state).toMatchObject({ phase: "focus", round: 2 });
    state = advance(step.state, t1 + 30 * MIN).state; // round 2 ends
    expect(state).toMatchObject({
      phase: "longBreak",
      round: 2,
      durationMs: 15 * MIN,
    });
    state = advance(state, t1 + 45 * MIN).state;
    expect(state).toMatchObject({ phase: "focus", round: 3 });
    step = advance(state, t1 + 70 * MIN);
    expect(step.state).toEqual(IDLE);
    expect(step.events.at(-1)).toEqual({
      type: "sessionEnded",
      at: t1 + 70 * MIN,
      completed: true,
    });
  });

  it("catches up several phases after a long suspension or restart", () => {
    const state = start(config(), T0).state;
    const step = advance(state, T0 + 3 * 3_600_000);
    expect(step.state).toEqual(IDLE);
    const focus = step.events.filter((e) => e.type === "focusTime");
    expect(focus).toHaveLength(3);
    expect(focus.map((e) => e.at)).toEqual([
      T0 + 25 * MIN,
      T0 + 55 * MIN,
      T0 + 95 * MIN,
    ]);
  });

  it("waits for the user between phases without autoStart", () => {
    const state = start(config({ autoStart: false }), T0).state;
    const step = advance(state, T0 + 26 * MIN);
    expect(step.state).toMatchObject({
      status: "waiting",
      phase: "break",
      endsAt: null,
      remainingMs: 5 * MIN,
    });
    expect(inFocus(step.state)).toBe(false);
    // Waiting never advances on its own.
    expect(advance(step.state, T0 + 999 * MIN).state).toBe(step.state);
    const resumed = resume(step.state, T0 + 40 * MIN).state;
    expect(resumed).toMatchObject({ status: "running", endsAt: T0 + 45 * MIN });
  });

  it("pauses and resumes with the remaining time kept", () => {
    const state = start(config(), T0).state;
    const paused = pause(state, T0 + 10 * MIN).state;
    expect(paused).toMatchObject({
      status: "paused",
      endsAt: null,
      remainingMs: 15 * MIN,
    });
    expect(inFocus(paused)).toBe(true); // still blocking while paused
    expect(advance(paused, T0 + 500 * MIN).state).toBe(paused);
    const resumed = resume(paused, T0 + 60 * MIN).state;
    expect(resumed.endsAt).toBe(T0 + 75 * MIN);
  });

  it("pausing after the phase already ended catches up first", () => {
    const state = start(config(), T0).state;
    const step = pause(state, T0 + 26 * MIN);
    expect(step.state).toMatchObject({
      status: "paused",
      phase: "break",
      remainingMs: 4 * MIN,
    });
    expect(step.events.some((e) => e.type === "focusTime")).toBe(true);
  });

  it("skip ends the phase now and credits focus time spent", () => {
    const state = start(config(), T0).state;
    const step = skip(state, T0 + 10 * MIN);
    expect(step.state).toMatchObject({ phase: "break", endsAt: T0 + 15 * MIN });
    expect(step.events).toContainEqual({
      type: "focusTime",
      ms: 10 * MIN,
      at: T0 + 10 * MIN,
      completed: false,
    });
    expect(step.events[0]).toMatchObject({ skipped: true });
    // Skipping a break moves to the next focus round.
    expect(skip(step.state, T0 + 11 * MIN).state).toMatchObject({
      phase: "focus",
      round: 2,
    });
  });

  it("stop ends the session and credits partial focus time", () => {
    const state = start(config(), T0).state;
    const step = stop(state, T0 + 7 * MIN);
    expect(step.state).toEqual(IDLE);
    expect(step.events).toEqual([
      { type: "focusTime", ms: 7 * MIN, at: T0 + 7 * MIN, completed: false },
      { type: "sessionEnded", at: T0 + 7 * MIN, completed: false },
    ]);
    expect(stop(IDLE, T0).events).toEqual([]);
  });

  it("one round with no long break ends after the focus", () => {
    const plan = planFrom(config({ rounds: 1, longBreakEvery: 0 }));
    expect(nextPhase(plan, "focus", 1)).toBeNull();
    const plan4 = planFrom(config({ rounds: 4, longBreakEvery: 0 }));
    expect(nextPhase(plan4, "focus", 2)).toEqual({ phase: "break", round: 2 });
  });
});

describe("parseTimerState", () => {
  it("round-trips a valid state", () => {
    const state = start(config(), T0).state;
    expect(parseTimerState(JSON.parse(JSON.stringify(state)), T0)).toEqual(
      state,
    );
  });
  it("falls back to idle on malformed or hostile input", () => {
    for (const raw of [
      null,
      42,
      "running",
      [],
      { status: "running" },
      { status: "running", phase: "focus", plan: {} },
      { status: "bogus", phase: "focus" },
      {
        status: "running",
        phase: "focus",
        plan: planFrom(config()),
        endsAt: null,
      },
      { status: "running", phase: "nap", plan: planFrom(config()), endsAt: T0 },
      {
        status: "running",
        phase: "focus",
        plan: { ...planFrom(config()), focusMs: -5 },
        endsAt: T0,
      },
    ])
      expect(parseTimerState(raw, T0)).toEqual(IDLE);
  });
  it("clamps an end time far in the future and an out-of-range round", () => {
    const state = start(config(), T0).state;
    const parsed = parseTimerState(
      { ...state, endsAt: T0 + 9e12, round: 99 },
      T0,
    );
    expect(parsed.endsAt).toBe(T0 + 25 * MIN);
    expect(parsed.round).toBe(3);
  });
});
