import { cn } from "@unmetered/ui";
import {
  CalendarClock,
  Lock,
  ShieldCheck,
  ShieldOff,
  Timer,
} from "lucide-react";
import type { ReactNode } from "react";
import { formatTime } from "../core/format";
import type { LockState } from "../core/lock";
import {
  describeSource,
  governingSources,
  modeUntil,
  type Policy,
} from "../core/policy";
import type { Phase, TimerState } from "../core/timer";

/** Unmetered mark (lime U on a dark tile) with the Focus shield, as in the toolbar icon. */
export function FocusMark({
  size = 28,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      aria-hidden="true"
      className={cn("shrink-0", className)}
    >
      <rect width="32" height="32" rx="8" fill="#101217" />
      <rect
        x="0.5"
        y="0.5"
        width="31"
        height="31"
        rx="7.5"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.08"
      />
      <path
        d="M8 7v9.5c0 5.2 3 8.5 8 8.5s8-3.3 8-8.5V7h-4.2v9.6c0 2.9-1.2 4.4-3.8 4.4s-3.8-1.5-3.8-4.4V7H8Z"
        fill="#A3E635"
      />
      <path
        d="M16 8.3l2.9 1.1v2.5c0 1.9-1.2 3.3-2.9 3.9-1.7-.6-2.9-2-2.9-3.9V9.4Z M16 10.6v2.1"
        fill="none"
        stroke="#A3E635"
        strokeOpacity="0.65"
        strokeWidth="1.1"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Circular progress ring around the countdown. */
export function TimerRing({
  progress,
  phase,
  paused,
  size = 168,
  children,
}: {
  progress: number;
  phase: Phase | null;
  paused?: boolean;
  size?: number;
  children: ReactNode;
}) {
  const stroke = 8;
  const radius = (size - stroke) / 2;
  const length = 2 * Math.PI * radius;
  const p = Math.min(1, Math.max(0, progress));
  const color =
    phase === null
      ? "var(--border-strong)"
      : paused
        ? "var(--subtle)"
        : phase === "focus"
          ? "var(--accent)"
          : "var(--break, #38bdf8)";
  return (
    <div
      className="relative grid place-items-center"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--elevated)"
          strokeWidth={stroke}
        />
        {phase !== null && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={length}
            strokeDashoffset={length * (1 - p)}
            className="transition-[stroke-dashoffset] duration-1000 ease-linear motion-reduce:transition-none"
          />
        )}
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        {children}
      </div>
    </div>
  );
}

/** One-line summary of what is blocked right now. */
export function PolicySummary({
  policy,
  now,
  className,
}: {
  policy: Policy;
  now: number;
  className?: string;
}) {
  const governing = governingSources(policy);
  const until = modeUntil(policy);
  const Icon =
    policy.mode === "off"
      ? ShieldOff
      : policy.mode === "allow"
        ? ShieldCheck
        : ShieldCheck;
  const title =
    policy.mode === "off"
      ? "Nothing is blocked right now"
      : policy.mode === "allow"
        ? "Only your allow list is open"
        : "Your block list is on";
  const detail =
    policy.mode === "off"
      ? "Start a focus session, add a schedule or turn on “Always block”."
      : `${governing.map(describeSource).join(" · ")}${until ? ` · until ${formatTime(until, now)}` : ""}`;
  return (
    <div
      className={cn("flex items-start gap-2.5", className)}
      data-testid="policy"
      data-mode={policy.mode}
    >
      <span
        className={cn(
          "mt-0.5 grid size-7 shrink-0 place-items-center rounded-md",
          policy.mode === "off"
            ? "bg-elevated text-muted"
            : "bg-accent-soft text-accent-fg",
        )}
      >
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <p className="text-[13px] font-medium text-fg">{title}</p>
        <p className="text-[12px] text-muted">{detail}</p>
      </div>
    </div>
  );
}

export function LockNote({
  lock,
  now,
  children,
}: {
  lock: LockState;
  now: number;
  children?: ReactNode;
}) {
  if (!lock.locked) return null;
  const text =
    lock.reason === "focus"
      ? `Changes that loosen blocking are locked until this focus round ends${lock.until ? ` (${formatTime(lock.until, now)})` : ""}.`
      : lock.reason === "schedule"
        ? `Changes that loosen blocking are locked while a schedule is active${lock.until ? ` (until ${formatTime(lock.until, now)})` : ""}.`
        : "Settings are protected by a password.";
  return (
    <div
      role="note"
      className="flex items-start gap-2 rounded-lg border border-line bg-warning-soft px-3 py-2 text-[12.5px] text-fg"
    >
      <Lock
        className="mt-0.5 size-3.5 shrink-0 text-warning"
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <p>{text}</p>
        {children}
      </div>
    </div>
  );
}

export function SourceIcon({
  kind,
}: {
  kind: "focus" | "schedule" | "always";
}) {
  const Icon =
    kind === "focus"
      ? Timer
      : kind === "schedule"
        ? CalendarClock
        : ShieldCheck;
  return <Icon className="size-3.5" aria-hidden="true" />;
}

/** Timer phase text with status. */
export function phaseText(timer: TimerState): string {
  if (timer.status === "idle") return "Ready to focus";
  const name =
    timer.phase === "focus"
      ? "Focus"
      : timer.phase === "longBreak"
        ? "Long break"
        : "Break";
  const rounds = timer.plan
    ? ` · round ${timer.round} of ${timer.plan.rounds}`
    : "";
  if (timer.status === "waiting") return `${name} next${rounds}`;
  if (timer.status === "paused") return `${name} paused${rounds}`;
  return `${name}${rounds}`;
}
