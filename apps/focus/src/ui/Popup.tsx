import {
  Button,
  EmptyState,
  Segmented,
  Spinner,
  Switch,
  ToastProvider,
  useToast,
} from "@unmetered/ui";
import {
  Ban,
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
  phaseText,
  PolicySummary,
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
        className="flex flex-col items-center gap-3 px-4 pt-5 pb-4"
      >
        <TimerRing
          progress={progress}
          phase={active ? timer.phase : null}
          paused={timer.status !== "running"}
        >
          <div>
            <p
              className="tabular text-[40px] leading-none font-semibold tracking-tight"
              data-testid="countdown"
              aria-live="off"
            >
              {formatCountdown(
                active ? left : settings.timer.focusMinutes * 60_000,
              )}
            </p>
            <p className="mt-1.5 text-[12px] text-muted" data-testid="phase">
              {phaseText(timer)}
            </p>
          </div>
        </TimerRing>
        <div className="flex items-center gap-2">
          {timer.status === "idle" && (
            <Button
              variant="primary"
              className="h-9 px-5"
              onClick={() => void act("start")}
            >
              <Play aria-hidden="true" />
              Start focus
            </Button>
          )}
          {timer.status === "running" && (
            <Button
              className="h-9 px-4"
              disabled={busyLocked}
              onClick={() => void act("pause")}
            >
              <Pause aria-hidden="true" />
              Pause
            </Button>
          )}
          {(timer.status === "paused" || timer.status === "waiting") && (
            <Button
              variant="primary"
              className="h-9 px-4"
              onClick={() => void act("resume")}
            >
              <Play aria-hidden="true" />
              {timer.status === "waiting"
                ? `Start ${timer.phase === "focus" ? "focus" : "break"}`
                : "Resume"}
            </Button>
          )}
          {active && (
            <>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Skip to next phase"
                title="Skip to next phase"
                disabled={busyLocked}
                onClick={() => void act("skip")}
              >
                <SkipForward />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Stop session"
                title="Stop session"
                disabled={busyLocked}
                onClick={() => void act("stop")}
              >
                <Square />
              </Button>
            </>
          )}
        </div>
        {timer.status === "idle" && (
          <p className="text-[11.5px] text-subtle">
            {settings.timer.focusMinutes} min focus ·{" "}
            {settings.timer.breakMinutes} min break · {settings.timer.rounds}{" "}
            {settings.timer.rounds === 1 ? "round" : "rounds"}
          </p>
        )}
      </section>

      <div className="flex flex-col gap-2.5 border-t border-line px-4 py-3">
        <PolicySummary
          policy={policy}
          now={now}
          className="rounded-lg border border-line bg-surface p-2.5"
        />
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
      </div>

      <div className="flex flex-col divide-y divide-[var(--border)] border-t border-line px-4">
        <div className="flex items-center justify-between gap-4 py-2.5">
          <label htmlFor="always" className="min-w-0">
            <span className="block text-[12.5px] font-medium">
              Always block my list
            </span>
            <span className="block text-[11.5px] text-muted">
              Off: only during schedules and focus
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
        <div className="flex items-center justify-between gap-4 py-2.5">
          <span className="text-[12.5px] font-medium" id="focus-list-label">
            During focus
          </span>
          <Segmented
            size="sm"
            label="List used during focus"
            value={settings.timer.list}
            onValueChange={async (list) => {
              const r = await send({
                type: "updateSettings",
                patch: { timer: { list } },
              });
              if (!r.ok) toast({ title: r.error, tone: "error" });
            }}
            options={[
              { value: "block", label: "Block list" },
              { value: "allow", label: "Allow list only" },
            ]}
          />
        </div>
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

  if (tab === null) return <div className="h-9" />;
  if (!tab.host)
    return (
      <p className="flex h-9 items-center gap-2 rounded-md border border-dashed border-line px-3 text-[12px] text-subtle">
        <Globe className="size-3.5 shrink-0" aria-hidden="true" />
        Open a website to block it from here.
      </p>
    );
  return (
    <Button
      className="h-9 w-full justify-start"
      disabled={tab.listed}
      data-testid="block-this-site"
      onClick={async () => {
        const r = await send<{ host: string; added: number }>({
          type: "blockActiveTab",
          windowId,
        });
        if (!r.ok) toast({ title: r.error, tone: "error" });
        else
          toast({ title: `${r.host} is on your block list`, tone: "success" });
      }}
    >
      <Ban aria-hidden="true" />
      <span className="min-w-0 truncate">
        {tab.listed ? `${tab.host} is on your block list` : `Block ${tab.host}`}
      </span>
    </Button>
  );
}
