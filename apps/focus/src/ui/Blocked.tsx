import { Button, Input, Spinner } from "@unmetered/ui";
import {
  ArrowLeft,
  ArrowRight,
  Clock,
  LockKeyhole,
  Unlock,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { quoteFor } from "../core/content";
import { formatCountdown, formatTime } from "../core/format";
import type { LockState } from "../core/lock";
import { phraseMatches } from "../core/messages";
import { describeEntry, displayHost, parseWebUrl } from "../core/patterns";
import { describeSource, type BlockInfo } from "../core/policy";
import { FocusMark, SiteAvatar, SourceIcon } from "./parts";
import { send, useLive, useThemeSync } from "./state";

interface FrictionView {
  canUnblock: boolean;
  allowUnblock: boolean;
  unblockMinutes: number;
  waitSeconds: number;
  requirePhrase: boolean;
  phrase: string;
}
interface Description {
  block: BlockInfo | null;
  friction: FrictionView;
  lock: LockState;
  showQuote: boolean;
}

function targetUrl(): string | null {
  const params = new URLSearchParams(location.hash.slice(1));
  const url = params.get("u");
  return url && parseWebUrl(url) ? url : null;
}

/** Leaves the blocked page for the page before the blocked one, or a new tab page. */
async function goBack() {
  // History is [previous page, blocked address, this page] when the
  // blocked navigation came from another page.
  if (history.length > 2) {
    history.go(-2);
    return;
  }
  const tab = await browser.tabs.getCurrent();
  if (tab?.id !== undefined)
    await browser.tabs.update(tab.id, { url: "chrome://newtab/" });
}

export function Blocked() {
  useThemeSync();
  const url = useMemo(targetUrl, []);
  const live = useLive();
  const [info, setInfo] = useState<Description | null | "error">(null);
  const version =
    live && !(live instanceof Error)
      ? `${live.timer.status}${live.timer.phase}${JSON.stringify(live.policy.sources.map((s) => s.kind))}${live.unblocks.length}${live.settings.blockList.length}${live.settings.allowList.length}`
      : "";

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    void send<Omit<Description, "ok">>({ type: "describeBlock", url }).then(
      (r) => {
        if (cancelled) return;
        setInfo(r.ok ? (r as unknown as Description) : "error");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [url, version]);

  const now = live && !(live instanceof Error) ? live.now : Date.now();
  const host = url ? displayHost(url) : null;
  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-5 py-10">
      <Backdrop />
      <div className="relative w-full max-w-[520px]">
        {!url || !host ? (
          <Card>
            <Header title="Nothing to show here" />
            <p className="text-center text-[13.5px] text-muted">
              This page appears when Unmetered Focus blocks a site.
            </p>
          </Card>
        ) : info === null ? (
          <div className="grid place-items-center py-20">
            <Spinner label="Loading" />
          </div>
        ) : info === "error" ? (
          <Card>
            <Header title={`${host} is blocked`} />
            <p className="text-center text-[13.5px] text-muted">
              The details couldn't be loaded. Reload the page to try again.
            </p>
          </Card>
        ) : info.block ? (
          <BlockedCard url={url} info={info} block={info.block} now={now} />
        ) : (
          <Card>
            <Header
              title={`${host} isn't blocked any more`}
              subtitle="The session or schedule that blocked it has ended, or it was unblocked."
            />
            <div className="flex justify-center">
              <Button
                variant="primary"
                className="h-9 px-4"
                onClick={() => location.replace(url)}
              >
                Continue to {host}
                <ArrowRight aria-hidden="true" />
              </Button>
            </div>
          </Card>
        )}
        <p className="mt-6 text-center text-[11.5px] text-subtle">
          Unmetered Focus · blocking runs on this device, nothing is sent
          anywhere
        </p>
      </div>
    </main>
  );
}

function BlockedCard({
  url,
  info,
  block,
  now,
}: {
  url: string;
  info: Description;
  block: BlockInfo;
  now: number;
}) {
  const [step, setStep] = useState<"idle" | "friction">("idle");
  const reason =
    block.reason.kind === "entry"
      ? `It matches ${describeEntry(block.reason.entry).replace(/^Addresses/, "addresses")} on your block list.`
      : "Only sites on your allow list are open right now.";
  const left = block.until !== null ? block.until - now : null;
  return (
    <Card>
      <Header
        title="Time to focus"
        subtitle={
          <span className="inline-flex items-center gap-2 rounded-full border border-line bg-panel py-1 pr-3 pl-1">
            <SiteAvatar host={block.host} size={22} />
            <span>
              <span
                className="font-semibold text-fg"
                data-testid="blocked-host"
              >
                {block.host}
              </span>{" "}
              is blocked
            </span>
          </span>
        }
      />
      {left !== null && left > 0 && (
        <div className="flex flex-col items-center gap-1">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">
            <Clock className="size-3.5" aria-hidden="true" />
            Open again in
          </p>
          <p
            className="tabular text-[48px] leading-none font-semibold tracking-tight text-fg"
            data-testid="blocked-left"
          >
            {formatCountdown(left)}
          </p>
        </div>
      )}
      <div className="flex flex-col gap-3 rounded-xl border border-line bg-panel px-4 py-3">
        <p className="text-[13px] text-fg" data-testid="blocked-reason">
          {reason}
        </p>
        <ul className="flex flex-col gap-1.5" aria-label="Why it is blocked">
          {block.sources.map((source) => (
            <li
              key={`${source.kind}${source.kind === "schedule" ? source.id : ""}`}
              className="flex items-center gap-2 text-[12.5px] text-muted"
            >
              <span className="grid size-5 place-items-center rounded bg-accent-soft text-accent-fg">
                <SourceIcon kind={source.kind} />
              </span>
              <span className="min-w-0 flex-1">{describeSource(source)}</span>
              {source.kind !== "always" && source.until !== null && (
                <span className="tabular shrink-0">
                  until {formatTime(source.until, now)}
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>

      {info.showQuote && (
        <blockquote className="px-2 text-center text-[14.5px] leading-relaxed text-muted italic">
          {quoteFor(now)}
        </blockquote>
      )}

      {step === "idle" ? (
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button
            variant="primary"
            className="h-9 px-4"
            onClick={() => void goBack()}
          >
            <ArrowLeft aria-hidden="true" />
            Go back
          </Button>
          {info.friction.canUnblock ? (
            <Button
              variant="ghost"
              className="h-9 px-3 text-muted"
              onClick={() => setStep("friction")}
            >
              <Unlock aria-hidden="true" />
              Unblock for {info.friction.unblockMinutes} min
            </Button>
          ) : (
            info.friction.allowUnblock && (
              <p className="flex w-full items-center justify-center gap-1.5 text-[12px] text-subtle">
                <LockKeyhole className="size-3.5" aria-hidden="true" />
                Unblocking is locked until this{" "}
                {info.lock.reason === "schedule"
                  ? "schedule"
                  : "focus round"}{" "}
                ends.
              </p>
            )
          )}
        </div>
      ) : (
        <UnblockFlow
          url={url}
          friction={info.friction}
          onCancel={() => setStep("idle")}
        />
      )}
    </Card>
  );
}

function UnblockFlow({
  url,
  friction,
  onCancel,
}: {
  url: string;
  friction: FrictionView;
  onCancel: () => void;
}) {
  const [token, setToken] = useState<string | null>(null);
  const [readyAt, setReadyAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [phrase, setPhrase] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void send<{ token: string | null; readyAt: number }>({
      type: "beginUnblock",
      url,
    }).then((r) => {
      if (!r.ok) setError(r.error);
      else if (r.token === null) location.replace(url);
      else {
        setToken(r.token);
        setReadyAt(r.readyAt);
      }
    });
  }, [url]);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  const wait = Math.max(0, readyAt - now);
  const phraseOk =
    !friction.requirePhrase || phraseMatches(phrase, friction.phrase);
  const ready = token !== null && wait === 0 && phraseOk;

  const confirm = async () => {
    if (!token) return;
    setBusy(true);
    const r = await send<{ url: string }>({
      type: "confirmUnblock",
      token,
      phrase,
    });
    setBusy(false);
    if (!r.ok) setError(r.error);
    else location.replace(r.url);
  };

  return (
    <form
      className="flex flex-col gap-3 rounded-xl border border-line-strong bg-surface p-4"
      aria-label="Unblock this site"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) void confirm();
      }}
    >
      <p className="text-[13px] text-fg">
        Unblock this site for {friction.unblockMinutes}{" "}
        {friction.unblockMinutes === 1 ? "minute" : "minutes"}? Blocking comes
        back on its own.
      </p>
      {friction.waitSeconds > 0 && (
        <p
          className="text-[12.5px] text-muted"
          aria-live="polite"
          data-testid="unblock-wait"
        >
          {wait > 0
            ? `Take a moment. You can continue in ${Math.ceil(wait / 1000)} s.`
            : "You can continue now."}
        </p>
      )}
      {friction.requirePhrase && (
        <label className="flex flex-col gap-1.5 text-[12.5px] text-muted">
          <span>
            Type{" "}
            <span className="font-medium text-fg select-none">
              “{friction.phrase}”
            </span>{" "}
            to continue
          </span>
          <Input
            value={phrase}
            onChange={(e) => setPhrase(e.target.value)}
            onPaste={(e) => e.preventDefault()}
            autoComplete="off"
            spellCheck={false}
            aria-label="Phrase"
            autoFocus
          />
        </label>
      )}
      {error && (
        <p role="alert" className="text-[12.5px] text-danger">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Stay focused
        </Button>
        <Button type="submit" disabled={!ready || busy}>
          Unblock for {friction.unblockMinutes} min
        </Button>
      </div>
    </form>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-5 rounded-2xl border border-line bg-surface p-6 shadow-pop sm:p-8">
      {children}
    </section>
  );
}

function Header({
  title,
  subtitle,
}: {
  title: string;
  subtitle?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <FocusMark size={56} className="shadow-sm" />
      <h1 className="text-[22px] font-semibold tracking-tight text-fg">
        {title}
      </h1>
      {subtitle && <p className="text-[14px] text-muted">{subtitle}</p>}
    </div>
  );
}

/** Soft, static background: two blurred tints. No animation. */
function Backdrop() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      <div className="absolute -top-40 left-1/2 size-[520px] -translate-x-1/2 rounded-full bg-[var(--accent)] opacity-[0.08] blur-3xl" />
      <div className="absolute -bottom-48 right-[-120px] size-[420px] rounded-full bg-[#38bdf8] opacity-[0.06] blur-3xl" />
    </div>
  );
}
