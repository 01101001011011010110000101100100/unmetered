import {
  Button,
  cn,
  EmptyState,
  Spinner,
  SupportButton,
  SupportPrompt,
  Switch,
  ToastProvider,
  useToast,
} from "@unmetered/ui";
import {
  Ban,
  Check,
  CircleAlert,
  Globe,
  Pause,
  Play,
  Settings,
  SkipForward,
  Square,
} from "lucide-react";
import { useEffect, useState } from "react";
import { formatCountdown, formatMinutes } from "../core/format";
import { totals } from "../core/stats";
import type { TimerAction } from "../core/messages";
import { remaining } from "../core/timer";
import {
  FocusMark,
  LockNote,
  PhasePill,
  phaseText,
  PolicySummary,
  RoundDots,
  SiteAvatar,
  TimerRing,
} from "./parts";
import { openOptions, send, useLive, useThemeSync, type Live } from "./state";

export function Popup() {
  useThemeSync();
  return (
    <ToastProvider>
      <PopupBody />
    </ToastProvider>
  );
}

function PopupBody() {
  const live = useLive();
  if (live === null)
    return (
      <div className="grid h-[420px] place-items-center">
        <Spinner label="Loading" />
      </div>
    );
  if (live instanceof Error)
    return (
      <EmptyState
        icon={<CircleAlert />}
        tone="error"
        title="Couldn't read your settings"
      >
        {live.message}
      </EmptyState>
    );
  return <Loaded live={live} />;
}

function Loaded({ live }: { live: Live }) {
  const toast = useToast();
  const { timer, now, settings, policy, lock } = live;
  const left = remaining(timer, now);
  const active = timer.status !== "idle";
  const progress = active && timer.durationMs ? 1 - left / timer.durationMs : 0;
  const busyLocked = lock.locked;
  const today = totals(live.stats, now, 1, 0);

  const act = async (action: TimerAction) => {
    const result = await send({ type: "timer", action });
    if (!result.ok) toast({ title: result.error, tone: "error" });
  };

  return (
    <div className="flex flex-col">
      <header className="flex items-center gap-2.5 border-b border-line px-4 py-3">
        <FocusMark size={28} />
        <div className="min-w-0 flex-1 leading-tight">
          <span className="block text-[10px] font-semibold tracking-[0.08em] text-subtle">
            UNMETERED LABS
          </span>
          <h1 className="text-[13.5px] font-semibold">Unmetered Focus</h1>
        </div>
        <SupportButton />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Open settings"
          title="Settings"
          onClick={() => openOptions()}
        >
          <Settings />
        </Button>
      </header>

      <section
        aria-label="Focus timer"
        className="relative flex flex-col items-center gap-3 overflow-hidden px-4 pt-3.5 pb-3.5"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-44 opacity-60"
          style={{
            background: `radial-gradient(60% 70% at 50% 0%, color-mix(in srgb, ${
              !active || timer.status === "paused"
                ? "var(--border-strong)"
                : timer.phase === "focus"
                  ? "var(--accent)"
                  : "var(--break)"
            } 16%, transparent), transparent)`,
          }}
        />
        <TimerRing
          progress={progress}
          phase={active ? timer.phase : null}
          paused={timer.status !== "running"}
          size={176}
          stroke={9}
          ticks
        >
          <div className="flex flex-col items-center gap-1.5">
            <PhasePill timer={timer} />
            <p
              className="tabular text-[40px] leading-none font-semibold tracking-tight"
              data-testid="countdown"
              aria-live="off"
            >
              {formatCountdown(
                active ? left : settings.timer.focusMinutes * 60_000,
              )}
            </p>
            <p className="sr-only" data-testid="phase">
              {phaseText(timer)}
            </p>
            {active ? (
              <RoundDots timer={timer} />
            ) : (
              <p className="text-[11px] text-muted">
                {settings.timer.rounds}{" "}
                {settings.timer.rounds === 1 ? "round" : "rounds"} ·{" "}
                {settings.timer.breakMinutes} min breaks
              </p>
            )}
          </div>
        </TimerRing>

        {timer.status === "idle" ? (
          <div className="flex w-full flex-col gap-2.5">
            <div
              className="grid grid-cols-4 gap-1 rounded-lg bg-elevated p-1"
              role="radiogroup"
              aria-label="Focus length"
            >
              {[15, 25, 45, 60].map((minutes) => {
                const on = settings.timer.focusMinutes === minutes;
                return (
                  <button
                    key={minutes}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={cn(
                      "tabular h-7 rounded-md text-[12px] font-medium transition-colors",
                      on
                        ? "bg-surface text-fg shadow-xs"
                        : "text-muted hover:text-fg",
                    )}
                    onClick={async () => {
                      const r = await send({
                        type: "updateSettings",
                        patch: { timer: { focusMinutes: minutes } },
                      });
                      if (!r.ok) toast({ title: r.error, tone: "error" });
                    }}
                  >
                    {minutes} min
                  </button>
                );
              })}
            </div>
            <Button
              variant="primary"
              className="h-10 w-full text-[14px]"
              onClick={() => void act("start")}
            >
              <Play aria-hidden="true" />
              Start focus
            </Button>
          </div>
        ) : (
          <div className="flex w-full items-center gap-2">
            {timer.status === "running" ? (
              <Button
                className="h-10 flex-1"
                disabled={busyLocked}
                onClick={() => void act("pause")}
              >
                <Pause aria-hidden="true" />
                Pause
              </Button>
            ) : (
              <Button
                variant="primary"
                className="h-10 flex-1"
                onClick={() => void act("resume")}
              >
                <Play aria-hidden="true" />
                {timer.status === "waiting"
                  ? `Start ${timer.phase === "focus" ? "focus" : "break"}`
                  : "Resume"}
              </Button>
            )}
            <Button
              variant="subtle"
              size="icon"
              className="size-10"
              aria-label="Skip to next phase"
              title="Skip to next phase"
              disabled={busyLocked}
              onClick={() => void act("skip")}
            >
              <SkipForward />
            </Button>
            <Button
              variant="subtle"
              size="icon"
              className="size-10"
              aria-label="Stop session"
              title="Stop session"
              disabled={busyLocked}
              onClick={() => void act("stop")}
            >
              <Square />
            </Button>
          </div>
        )}
      </section>

      <div className="flex flex-col gap-2 border-t border-line px-4 py-3">
        <div
          className={cn(
            "rounded-lg border",
            policy.mode === "off"
              ? "border-line bg-surface"
              : "border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--accent)_7%,var(--surface))]",
          )}
        >
          <PolicySummary policy={policy} now={now} className="p-2.5" />
          <div className="flex items-center justify-between gap-3 border-t border-[color-mix(in_srgb,var(--border)_70%,transparent)] px-2.5 py-2">
            <label
              htmlFor="always"
              className="min-w-0 text-[12px] leading-tight text-muted"
            >
              <span className="font-medium text-fg">Always block my list</span>
              <span className="block text-[11px]">
                {settings.alwaysBlock
                  ? "On, even outside schedules and focus"
                  : "Only during schedules and focus"}
              </span>
            </label>
            <Switch
              id="always"
              checked={settings.alwaysBlock}
              disabled={lock.locked && settings.alwaysBlock}
              onCheckedChange={async (checked) => {
                const r = await send({
                  type: "updateSettings",
                  patch: { alwaysBlock: checked },
                });
                if (!r.ok) toast({ title: r.error, tone: "error" });
              }}
            />
          </div>
        </div>
        <LockNote lock={lock} now={now}>
          {lock.reason === "password" && (
            <button
              type="button"
              className="mt-1 font-medium text-accent-fg hover:underline"
              onClick={() => openOptions("settings")}
            >
              Unlock in Settings
            </button>
          )}
        </LockNote>
        <BlockThisSite live={live} />
        <SupportPrompt product="Unmetered Focus" />
      </div>

      <footer className="flex items-center gap-2 border-t border-line px-4 py-2.5 text-[11.5px] text-subtle">
        <button
          type="button"
          className="tabular min-w-0 flex-1 truncate text-left hover:text-fg"
          title="Open stats"
          onClick={() => openOptions("stats")}
          data-testid="today"
        >
          Today: {formatMinutes(today.focusMinutes)} focused · {today.blocks}{" "}
          {today.blocks === 1 ? "block" : "blocks"}
        </button>
        <button
          type="button"
          className="shrink-0 font-medium text-accent-fg hover:underline"
          onClick={() => openOptions("lists")}
        >
          Edit lists ({settings.blockList.length + settings.allowList.length})
        </button>
      </footer>
    </div>
  );
}

function BlockThisSite({ live }: { live: Live }) {
  const toast = useToast();
  const [tab, setTab] = useState<{
    host: string | null;
    listed: boolean;
  } | null>(null);
  const [windowId, setWindowId] = useState<number | undefined>(undefined);
  const listCount = live.settings.blockList.length;
  useEffect(() => {
    let cancelled = false;
    void browser.windows
      .getCurrent()
      .then(
        (w) => w.id,
        () => undefined,
      )
      .then((windowId) => {
        setWindowId(windowId);
        return send<{ host: string | null; listed: boolean }>({
          type: "activeTab",
          windowId,
        });
      })
      .then((r) => {
        if (cancelled) return;
        if (r.ok) setTab({ host: r.host, listed: r.listed });
        else {
          console.warn("Unmetered Focus: active tab lookup failed:", r.error);
          setTab({ host: null, listed: false });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [listCount]);

  if (tab === null) return <div className="h-[52px]" />;
  if (!tab.host)
    return (
      <p className="flex h-[52px] items-center gap-2.5 rounded-lg border border-dashed border-line px-3 text-[12px] text-subtle">
        <Globe className="size-4 shrink-0" aria-hidden="true" />
        Open a website to block it from here.
      </p>
    );
  return (
    <div className="flex h-[52px] items-center gap-2.5 rounded-lg border border-line bg-surface px-2.5">
      <SiteAvatar host={tab.host} size={30} />
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate text-[13px] font-medium">{tab.host}</p>
        <p className="text-[11px] text-muted">
          {tab.listed ? "On your block list" : "This tab"}
        </p>
      </div>
      {tab.listed ? (
        <span className="inline-flex items-center gap-1 text-[12px] font-medium text-accent-fg">
          <Check className="size-3.5" aria-hidden="true" />
          Blocked
        </span>
      ) : (
        <Button
          size="sm"
          variant="danger"
          data-testid="block-this-site"
          aria-label={`Block ${tab.host}`}
          onClick={async () => {
            const r = await send<{ host: string; added: number }>({
              type: "blockActiveTab",
              windowId,
            });
            if (!r.ok) toast({ title: r.error, tone: "error" });
            else
              toast({
                title: `${r.host} is on your block list`,
                tone: "success",
              });
          }}
        >
          <Ban aria-hidden="true" />
          Block
        </Button>
      )}
    </div>
  );
}
