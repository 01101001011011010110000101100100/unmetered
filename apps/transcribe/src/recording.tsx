import { Button, cn } from "@unmetered/ui";
import { CircleAlert, Square, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  errorText,
  getRecording,
  startRecording,
  stopRecording,
  type RecordingStatus,
} from "./api";
import { clock } from "./labels";

const POLL_MS = 150;
/** Long enough to start talking before a muted microphone is suspected. */
const SILENT_MS = 4000;

/** The one recording there can be. Lives above the pages, so that it stays
 * visible on all of them. */
export function useRecording() {
  const [status, setStatus] = useState<RecordingStatus>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const active = Boolean(status?.recording);

  const refresh = useCallback(
    () =>
      getRecording().then(
        (next) => {
          setStatus(next);
          if (next.notice) setProblem(next.notice);
        },
        (e) => setProblem(errorText(e)),
      ),
    [],
  );
  useEffect(() => void refresh(), [refresh]);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [active, refresh]);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(undefined);
    try {
      await action();
      await refresh();
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return {
    recording: status?.recording ?? undefined,
    /** Why a recording did not start, or ended by itself. */
    problem,
    dismiss: () => setProblem(undefined),
    busy,
    start: () => run(startRecording),
    stop: () => run(stopRecording),
  };
}

export type RecordingControl = ReturnType<typeof useRecording>;

export function RecordingBar({
  control: { recording, problem, dismiss, busy, stop },
  onStopped,
}: {
  control: RecordingControl;
  onStopped: () => void;
}) {
  const stopButton = useRef<HTMLButtonElement>(null);
  const active = Boolean(recording);
  // The Record button disappears; its opposite takes over the keyboard focus.
  useEffect(() => {
    if (active) stopButton.current?.focus();
  }, [active]);

  if (recording) {
    const silent = !recording.heard && recording.elapsedMs > SILENT_MS;
    return (
      <section
        aria-label="Recording"
        className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-panel px-5 py-2.5 sm:px-8"
      >
        <span
          aria-hidden="true"
          className="size-2.5 shrink-0 rounded-full bg-[var(--danger)]"
        />
        <div className="min-w-0 flex-1">
          <p className="tabular text-[13px] font-medium">
            Recording {clock(recording.elapsedMs)}
          </p>
          <p
            role="status"
            className={cn(
              "truncate text-[12px] text-muted",
              silent && "whitespace-normal text-danger",
            )}
          >
            {silent
              ? "No sound yet. Check that the microphone is not muted."
              : recording.microphone || "Microphone"}
          </p>
        </div>
        <div
          aria-hidden="true"
          className="h-1.5 w-24 overflow-hidden rounded-full bg-[var(--control-border)]"
        >
          <div
            className="h-full origin-left bg-[var(--accent)] transition-transform duration-150"
            style={{ transform: `scaleX(${recording.level})` }}
          />
        </div>
        <Button
          ref={stopButton}
          variant="primary"
          disabled={busy}
          onClick={() => void stop().then(onStopped)}
        >
          <Square aria-hidden="true" />
          Stop and transcribe
        </Button>
      </section>
    );
  }
  if (!problem) return null;
  return (
    <div
      role="alert"
      className="flex items-center gap-3 border-b border-line bg-panel px-5 py-2.5 text-[13px] sm:px-8"
    >
      <CircleAlert aria-hidden="true" className="size-4 shrink-0 text-danger" />
      <p className="min-w-0 flex-1">{problem}</p>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label="Dismiss"
        onClick={dismiss}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}
