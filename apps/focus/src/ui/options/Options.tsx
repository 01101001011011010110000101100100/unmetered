import {
  Button,
  clampToBounds,
  cn,
  EmptyState,
  Input,
  ResizeHandle,
  Spinner,
  ToastProvider,
  TooltipProvider,
} from "@unmetered/ui";
import {
  BarChart3,
  CalendarClock,
  CircleAlert,
  Gauge,
  ListChecks,
  Settings,
  Timer,
} from "lucide-react";
import { useEffect, useState, type ComponentType } from "react";
import { formatCountdown } from "../../core/format";
import { remaining } from "../../core/timer";
import {
  FocusMark,
  LockNote,
  phaseText,
  PolicySummary,
  TimerRing,
} from "../parts";
import { send, useLive, useThemeSync, type Live } from "../state";
import { FrictionSection } from "./Friction";
import { GeneralSection } from "./General";
import { Lists } from "./Lists";
import { Schedules } from "./Schedules";
import { StatsSection } from "./Stats";
import { TimerSection } from "./Timer";

const SECTIONS = [
  { id: "lists", label: "Lists", icon: ListChecks, Component: Lists },
  {
    id: "schedules",
    label: "Schedules",
    icon: CalendarClock,
    Component: Schedules,
  },
  { id: "timer", label: "Focus timer", icon: Timer, Component: TimerSection },
  {
    id: "friction",
    label: "Friction",
    icon: Gauge,
    Component: FrictionSection,
  },
  { id: "stats", label: "Stats", icon: BarChart3, Component: StatsSection },
  {
    id: "settings",
    label: "Settings",
    icon: Settings,
    Component: GeneralSection,
  },
] as const satisfies readonly {
  id: string;
  label: string;
  icon: ComponentType;
  Component: ComponentType<{ live: Live }>;
}[];
type SectionId = (typeof SECTIONS)[number]["id"];

const NAV = { min: 180, max: 340, default: 224 };
const NAV_KEY = "focus-nav-width";

const sectionFromHash = (): SectionId => {
  const id = location.hash.slice(1);
  if (id === "allow") return "lists";
  return SECTIONS.some((s) => s.id === id) ? (id as SectionId) : "lists";
};

export function Options() {
  useThemeSync();
  return (
    <ToastProvider>
      <TooltipProvider>
        <OptionsBody />
      </TooltipProvider>
    </ToastProvider>
  );
}

function OptionsBody() {
  const live = useLive();
  const [section, setSection] = useState<SectionId>(sectionFromHash);
  const [nav, setNav] = useState(() =>
    clampToBounds(Number(localStorage.getItem(NAV_KEY) ?? NAV.default), NAV),
  );

  useEffect(() => {
    const onHash = () => setSection(sectionFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    const label = SECTIONS.find((s) => s.id === section)?.label;
    document.title = `${label} · Unmetered Focus`;
  }, [section]);

  const go = (id: SectionId) => {
    history.replaceState(null, "", `#${id}`);
    setSection(id);
    document.getElementById("main")?.focus({ preventScroll: true });
    document.getElementById("main")?.scrollTo({ top: 0 });
  };

  return (
    <div className="flex h-screen min-h-0 flex-col md:flex-row">
      <aside
        className="relative flex shrink-0 flex-col border-b border-line bg-panel md:h-full md:border-r md:border-b-0"
        style={{ "--nav": `${nav}px` } as React.CSSProperties}
      >
        <div className="flex h-full flex-col md:w-[var(--nav)]">
          <div className="flex items-center gap-2.5 px-4 py-3.5">
            <FocusMark size={28} />
            <div className="min-w-0 leading-tight">
              <span className="block text-[10px] font-semibold tracking-[0.08em] text-subtle">
                UNMETERED LABS
              </span>
              <span className="block truncate text-[14px] font-semibold">
                Unmetered Focus
              </span>
            </div>
          </div>
          <nav
            aria-label="Settings sections"
            className="scrollbar-none flex gap-1 overflow-x-auto px-2 pb-2 md:flex-col md:overflow-visible"
          >
            {SECTIONS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-current={section === id ? "page" : undefined}
                onClick={() => go(id)}
                className={cn(
                  "flex h-8 shrink-0 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[var(--ring)]",
                  section === id
                    ? "bg-active text-fg"
                    : "text-muted hover:bg-hover hover:text-fg",
                )}
              >
                <Icon className="size-4" aria-hidden="true" />
                {label}
              </button>
            ))}
          </nav>
          {live && !(live instanceof Error) && <NavStatus live={live} />}
        </div>
        <ResizeHandle
          edge="right"
          width={nav}
          bounds={NAV}
          label="Resize sidebar"
          className="hidden md:flex"
          onPreview={setNav}
          onCommit={(w) => {
            setNav(w);
            localStorage.setItem(NAV_KEY, String(w));
          }}
        />
      </aside>
      <main
        id="main"
        tabIndex={-1}
        className="min-h-0 min-w-0 flex-1 overflow-y-auto outline-none"
      >
        <div className="mx-auto flex max-w-[860px] flex-col gap-5 px-5 py-6 md:px-8 md:py-8">
          {live === null ? (
            <div className="grid place-items-center py-24">
              <Spinner label="Loading settings" />
            </div>
          ) : live instanceof Error ? (
            <EmptyState
              icon={<CircleAlert />}
              tone="error"
              title="Couldn't read your settings"
            >
              {live.message}. Reload the page to try again.
            </EmptyState>
          ) : (
            <Loaded live={live} section={section} />
          )}
        </div>
      </main>
    </div>
  );
}

function Loaded({ live, section }: { live: Live; section: SectionId }) {
  const { Component } = SECTIONS.find((s) => s.id === section)!;
  return (
    <>
      <LockNote lock={live.lock} now={live.now}>
        {live.lock.reason === "password" ? (
          <UnlockForm />
        ) : (
          <p className="mt-0.5 text-muted">
            You can still add sites to the block list.
          </p>
        )}
      </LockNote>
      {!live.lock.locked && live.password && <RelockBar />}
      <Component live={live} />
    </>
  );
}

function UnlockForm() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="mt-2 flex flex-wrap items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const r = await send({ type: "unlock", password });
        if (!r.ok) setError(r.error);
        else setPassword("");
      }}
    >
      <Input
        type="password"
        aria-label="Password"
        placeholder="Password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => {
          setPassword(e.target.value);
          setError(null);
        }}
        className="h-8 w-[220px] bg-surface"
      />
      <Button type="submit" size="sm" variant="primary" disabled={!password}>
        Unlock
      </Button>
      {error && (
        <span role="alert" className="text-[12px] text-danger">
          {error}
        </span>
      )}
    </form>
  );
}

function RelockBar() {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-panel px-3 py-2 text-[12.5px] text-muted">
      <span>Settings are unlocked for a few minutes.</span>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => void send({ type: "relock" })}
      >
        Lock now
      </Button>
    </div>
  );
}

function NavStatus({ live }: { live: Live }) {
  const { timer, now } = live;
  const active = timer.status !== "idle";
  const left = remaining(timer, now);
  const progress = active && timer.durationMs ? 1 - left / timer.durationMs : 0;
  return (
    <div className="mt-auto hidden flex-col gap-2.5 p-3 md:flex">
      {active && (
        <div className="flex items-center gap-3 rounded-xl border border-line bg-surface p-2.5">
          <TimerRing
            progress={progress}
            phase={timer.phase}
            paused={timer.status !== "running"}
            size={44}
            stroke={4}
          >
            <span />
          </TimerRing>
          <div className="min-w-0 leading-tight">
            <p className="tabular text-[18px] font-semibold">
              {formatCountdown(left)}
            </p>
            <p className="truncate text-[11.5px] text-muted">
              {phaseText(timer)}
            </p>
          </div>
        </div>
      )}
      <PolicySummary
        policy={live.policy}
        now={now}
        className="rounded-xl border border-line bg-surface p-2.5"
      />
    </div>
  );
}
