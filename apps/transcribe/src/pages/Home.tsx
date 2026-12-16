import {
  Button,
  cn,
  ConfirmDialog,
  EmptyState,
  Label,
  Progress,
  Select,
  Spinner,
  SupportPrompt,
  useToast,
} from "@unmetered/ui";
import {
  AudioLines,
  CircleAlert,
  FilePlus2,
  Mic,
  RotateCcw,
  Trash2,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  cancelJob,
  errorText,
  getJobs,
  getModels,
  onFilesDragged,
  pickFiles,
  removeJob,
  retryJob,
  setOptions,
  type Job,
  type Jobs,
  type Settings,
  type Tier,
} from "../api";
import { clock, languageName, LANGUAGES, TIERS } from "../labels";
import type { RecordingControl } from "../recording";
import { Transcript } from "./Transcript";

const POLL_MS = 500;
const isActive = (job: Job) =>
  job.status === "queued" || job.status === "running";

export function Home({
  recording,
  settings,
  onChange,
  onOpenModels,
}: {
  recording: RecordingControl;
  settings: Settings;
  onChange: (settings: Settings) => void;
  onOpenModels: () => void;
}) {
  const toast = useToast();
  const [list, setList] = useState<Jobs>();
  const [loadError, setLoadError] = useState<string>();
  const [installed, setInstalled] = useState<Tier[]>([]);
  const [openId, setOpenId] = useState<number>();
  const [removing, setRemoving] = useState<Job>();
  const [dragging, setDragging] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const jobs = list?.jobs ?? [];
  const busy = jobs.some(isActive);

  const refresh = useCallback(
    () => getJobs().then(setList, (e) => setLoadError(errorText(e))),
    [],
  );
  // A recording that ends, for whatever reason, adds a row.
  const recordingNow = Boolean(recording.recording);
  useEffect(() => void refresh(), [refresh, recordingNow]);
  useEffect(() => {
    // Without this the current model is still shown, only not the choice.
    getModels().then(
      ({ models }) =>
        setInstalled(models.filter((m) => m.installed).map((m) => m.tier)),
      () => undefined,
    );
  }, []);

  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [busy, refresh]);

  useEffect(() => {
    const stop = onFilesDragged((dragged) => {
      setDragging(dragged.kind === "over");
      if (dragged.kind === "added") void refresh();
      if (dragged.kind === "refused")
        toast({ tone: "error", title: dragged.message });
    });
    return () => void stop.then((unlisten) => unlisten());
  }, [refresh, toast]);

  // Announce files that finish while the page is open.
  const active = useRef(new Set<number>());
  useEffect(() => {
    if (!list) return;
    for (const job of list.jobs)
      if (job.status === "done" && active.current.has(job.id))
        toast({ tone: "success", title: `${job.name} is ready` });
    active.current = new Set(list.jobs.filter(isActive).map((j) => j.id));
  }, [list, toast]);

  const fail = (e: unknown) => toast({ tone: "error", title: errorText(e) });
  const run = (action: Promise<Jobs>) => void action.then(setList, fail);
  const choose = (change: Partial<Settings>) =>
    void setOptions({ ...settings, ...change }).then((saved) => {
      onChange(saved);
      return refresh();
    }, fail);
  const remove = (job: Job) => {
    run(removeJob(job.id));
    heading.current?.focus();
  };

  const opened = jobs.find((job) => job.id === openId);
  if (opened)
    return (
      <Transcript
        key={opened.id}
        job={opened}
        onBack={() => setOpenId(undefined)}
      />
    );

  const add = (
    <div className="flex flex-wrap justify-center gap-2">
      {!recordingNow && (
        <Button
          variant="primary"
          disabled={recording.busy}
          onClick={() => void recording.start()}
        >
          <Mic aria-hidden="true" />
          Record
        </Button>
      )}
      <Button onClick={() => run(pickFiles())}>
        <FilePlus2 aria-hidden="true" />
        Add files
      </Button>
    </div>
  );

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1
          ref={heading}
          tabIndex={-1}
          className="text-[20px] font-semibold outline-none"
        >
          Transcribe
        </h1>
        {list?.tier && jobs.length > 0 && add}
      </header>

      <SupportPrompt product="Unmetered Transcribe" />

      {list?.tier && (
        <section
          aria-label="Options for new files and recordings"
          className="grid gap-3 sm:grid-cols-2"
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor="tier">Model</Label>
            <Select
              id="tier"
              value={list.tier}
              onChange={(e) => choose({ tier: e.target.value as Tier })}
            >
              {(installed.length ? installed : [list.tier]).map((tier) => (
                <option key={tier} value={tier}>
                  {TIERS[tier].name}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="language">Spoken language</Label>
            <Select
              id="language"
              value={settings.language ?? ""}
              onChange={(e) => choose({ language: e.target.value || null })}
            >
              <option value="">Detect automatically</option>
              {LANGUAGES.map(({ code, name }) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </Select>
          </div>
        </section>
      )}

      {list ? (
        <div
          className={cn(
            "flex flex-1 flex-col rounded-lg",
            dragging &&
              list.tier &&
              "outline-2 outline-dashed outline-offset-4 outline-[var(--ring)]",
          )}
        >
          {jobs.length > 0 ? (
            <ul className="divide-y divide-[var(--border)] rounded-lg border border-line bg-surface">
              {jobs.map((job) => (
                <JobRow
                  key={job.id}
                  job={job}
                  onOpen={() => setOpenId(job.id)}
                  onCancel={() => run(cancelJob(job.id))}
                  onRetry={() => run(retryJob(job.id))}
                  onRemove={() =>
                    job.status === "done" || job.recorded
                      ? setRemoving(job)
                      : remove(job)
                  }
                />
              ))}
            </ul>
          ) : (
            <div className="grid flex-1 place-items-center">
              {list.tier ? (
                <EmptyState
                  icon={<AudioLines />}
                  title="Record, or drop audio and video files here"
                  action={add}
                >
                  Everything is transcribed on this PC and never uploaded.
                </EmptyState>
              ) : (
                <EmptyState
                  icon={<AudioLines />}
                  title="First, download a speech model"
                  action={
                    <Button variant="primary" onClick={onOpenModels}>
                      Choose a model
                    </Button>
                  }
                >
                  A model turns speech into text on this PC. You need at least
                  one, and only once.
                </EmptyState>
              )}
            </div>
          )}
        </div>
      ) : loadError ? (
        <EmptyState
          icon={<CircleAlert />}
          tone="error"
          title="Your files could not be listed"
        >
          {loadError}
        </EmptyState>
      ) : (
        <div className="grid flex-1 place-items-center">
          <Spinner label="Loading files" />
        </div>
      )}

      <ConfirmDialog
        open={removing !== undefined}
        onOpenChange={(open) => !open && setRemoving(undefined)}
        title={
          removing?.recorded
            ? "Delete this recording?"
            : "Delete this transcript?"
        }
        description={
          removing &&
          (removing.recorded
            ? `${removing.name}, its sound and its text will be deleted. This cannot be undone.`
            : `The text of ${removing.name} and your edits will be deleted. The original file stays where it is.`)
        }
        confirmLabel="Delete"
        onConfirm={() => removing && remove(removing)}
      />
    </>
  );
}

function JobRow({
  job,
  onOpen,
  onCancel,
  onRetry,
  onRemove,
}: {
  job: Job;
  onOpen: () => void;
  onCancel: () => void;
  onRetry: () => void;
  onRemove: () => void;
}) {
  const nameId = `job-${job.id}`;
  const progress = job.durationMs
    ? Math.min(1, job.positionMs / job.durationMs)
    : undefined;
  const canOpen =
    job.status === "done" ||
    (job.status === "running" && job.positionMs > 0) ||
    // Its sound can be saved even when there is no text.
    (job.recorded && !isActive(job));

  return (
    <li aria-labelledby={nameId} className="flex items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p id={nameId} className="truncate text-[13px] font-medium">
          {job.name}
        </p>
        <p
          className={cn(
            "tabular mt-0.5 text-[12px] text-muted",
            job.status === "failed" && "text-danger",
          )}
        >
          {describe(job)}
        </p>
        {job.status === "running" && (
          <Progress
            className="mt-2"
            label={`Transcribing ${job.name}`}
            value={progress}
          />
        )}
      </div>
      <div className="flex shrink-0 gap-1.5">
        {canOpen && (
          <Button size="sm" aria-describedby={nameId} onClick={onOpen}>
            Open
          </Button>
        )}
        {(job.status === "failed" || job.status === "cancelled") && (
          <Button size="sm" aria-describedby={nameId} onClick={onRetry}>
            <RotateCcw aria-hidden="true" />
            {job.recorded && job.status === "cancelled"
              ? "Transcribe"
              : "Try again"}
          </Button>
        )}
        {isActive(job) ? (
          <Button size="sm" aria-describedby={nameId} onClick={onCancel}>
            Cancel
          </Button>
        ) : (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={
              job.status === "done" || job.recorded ? "Delete" : "Remove"
            }
            aria-describedby={nameId}
            onClick={onRemove}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        )}
      </div>
    </li>
  );
}

function describe(job: Job): ReactNode {
  const length = job.durationMs === null ? undefined : clock(job.durationMs);
  switch (job.status) {
    case "queued":
      return "Waiting";
    case "cancelled":
      return job.message ?? "Cancelled";
    case "failed":
      return job.message;
    case "running":
      // Loading a large model takes a few seconds.
      return job.durationMs === null && job.positionMs === 0
        ? "Starting"
        : [
            length
              ? `${clock(job.positionMs)} of ${length}`
              : clock(job.positionMs),
            device(job),
          ].join(" · ");
    case "done":
      return (
        job.message ??
        [
          length,
          job.language && languageName(job.language),
          TIERS[job.tier].name,
        ]
          .filter(Boolean)
          .join(" · ")
      );
  }
}

export const device = (job: Job) =>
  job.gpu ??
  (job.fellBack ? "Processor (the graphics card failed)" : "Processor");
