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
  stroke = 8,
  ticks = false,
  children,
}: {
  progress: number;
  phase: Phase | null;
  paused?: boolean;
  size?: number;
  stroke?: number;
  /** Minute ticks inside the ring, like a watch face. */
  ticks?: boolean;
  children: ReactNode;
}) {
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
  const glow = phase !== null && !paused;
  const c = size / 2;
  const inner = radius - stroke / 2 - 6;
  return (
    <div
      className="relative grid place-items-center"
      style={{ width: size, height: size }}
    >
      {glow && (
        <div
          aria-hidden="true"
          className="absolute inset-[22%] rounded-full opacity-[0.22] blur-2xl motion-reduce:hidden"
          style={{ background: color }}
        />
      )}
      <svg
        width={size}
        height={size}
        className="relative -rotate-90"
        aria-hidden="true"
      >
        {ticks &&
          Array.from({ length: 60 }, (_, i) => {
            const a = (i / 60) * 2 * Math.PI;
            const major = i % 5 === 0;
            const r1 = inner - (major ? 6 : 3);
            return (
              <line
                key={i}
                x1={c + inner * Math.cos(a)}
                y1={c + inner * Math.sin(a)}
                x2={c + r1 * Math.cos(a)}
                y2={c + r1 * Math.sin(a)}
                stroke="var(--border-strong)"
                strokeOpacity={major ? 0.9 : 0.45}
                strokeWidth={major ? 1.5 : 1}
                strokeLinecap="round"
              />
            );
          })}
        <circle
          cx={c}
          cy={c}
          r={radius}
          fill="none"
          stroke="var(--elevated)"
          strokeWidth={stroke}
        />
        {phase !== null && (
          <circle
            cx={c}
            cy={c}
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={length}
            strokeDashoffset={length * (1 - Math.max(p, 0.004))}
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

/** First-letter avatar for a site, coloured from its name so each site is recognisable. */
export function SiteAvatar({
  host,
  size = 28,
}: {
  host: string;
  size?: number;
}) {
  let hash = 0;
  for (const ch of host) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = hash % 360;
  const letter =
    host
      .replace(/^www\./, "")
      .charAt(0)
      .toUpperCase() || "?";
  return (
    <span
      aria-hidden="true"
      className="grid shrink-0 place-items-center rounded-lg font-semibold text-white"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.45),
        background: `linear-gradient(135deg, hsl(${hue} 62% 52%), hsl(${(hue + 28) % 360} 58% 40%))`,
      }}
    >
      {letter}
    </span>
  );
}

/** Small uppercase pill naming the timer phase. */
export function PhasePill({ timer }: { timer: TimerState }) {
  const idle = timer.status === "idle";
  const focus = timer.phase === "focus";
  const label = idle
    ? "Ready"
    : timer.status === "paused"
      ? "Paused"
      : timer.status === "waiting"
        ? "Up next"
        : focus
          ? "Focus"
          : timer.phase === "longBreak"
            ? "Long break"
            : "Break";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-[0.08em] uppercase",
        idle || timer.status === "paused"
          ? "bg-elevated text-muted"
          : focus
            ? "bg-accent-soft text-accent-fg"
            : "bg-[color-mix(in_srgb,var(--break)_16%,transparent)] text-[var(--break)]",
      )}
    >
      {label}
    </span>
  );
}

/** One dot per round; filled up to the current round. */
export function RoundDots({ timer }: { timer: TimerState }) {
  if (!timer.plan || timer.status === "idle") return null;
  const total = timer.plan.rounds;
  return (
    <span
      className="flex items-center gap-1"
      role="img"
      aria-label={`Round ${timer.round} of ${total}`}
    >
      {Array.from({ length: Math.min(total, 12) }, (_, i) => (
        <span
          key={i}
          className={cn(
            "size-1.5 rounded-full",
            i < timer.round - 1
              ? "bg-accent"
              : i === timer.round - 1
                ? "bg-accent ring-2 ring-[color-mix(in_srgb,var(--accent)_35%,transparent)]"
                : "bg-[var(--border-strong)]",
          )}
        />
      ))}
    </span>
  );
}

/** One-line summary of what is blocked right now. */
/** Short label for a blocking source, for chips next to the timer (no round numbers). */
function sourceChip(
  source: ReturnType<typeof governingSources>[number],
): string {
  if (source.kind === "always") return "Always on";
  if (source.kind === "schedule") return source.name;
  return "Focus round";
}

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
  const off = policy.mode === "off";
  const Icon = off ? ShieldOff : ShieldCheck;
  const title = off
    ? "Nothing is blocked right now"
    : policy.mode === "allow"
      ? "Only your allow list is open"
      : "Your block list is on";
  return (
    <div
      className={cn("flex items-start gap-2.5", className)}
      data-testid="policy"
      data-mode={policy.mode}
    >
      <span
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-lg",
          off ? "bg-elevated text-muted" : "bg-accent-soft text-accent-fg",
        )}
      >
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-[13px] font-medium text-fg">{title}</p>
          {until !== null && (
            <span className="tabular shrink-0 text-[11.5px] text-muted">
              until {formatTime(until, now)}
            </span>
          )}
        </div>
        {off ? (
          <p className="text-[12px] text-muted">
            Start a focus session, add a schedule or turn on “Always block”.
          </p>
        ) : (
          <ul className="mt-1 flex flex-wrap gap-1" aria-label="Why">
            {governing.map((source, i) => (
              <li
                key={i}
                title={describeSource(source)}
                className="inline-flex max-w-full items-center gap-1 rounded-md border border-line bg-surface px-1.5 py-0.5 text-[11px] text-muted"
              >
                <SourceIcon kind={source.kind} />
                <span className="truncate">{sourceChip(source)}</span>
              </li>
            ))}
          </ul>
        )}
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
