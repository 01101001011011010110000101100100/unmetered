import {
  Button,
  cn,
  ConfirmDialog,
  EmptyState,
  Input,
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
  Search,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  cancelJob,
  errorText,
  getJobs,
  getModels,
  onFilesDragged,
  pickFiles,
  removeJob,
  retryJob,
  searchJobs,
  setOptions,
  type Job,
  type Jobs,
  type Settings,
  type Tier,
} from "../api";
import { clock, dayName, LANGUAGES, TIERS, timeOfDay } from "../labels";
import type { RecordingControl } from "../recording";
import { Transcript } from "./Transcript";

const POLL_MS = 500;
const SEARCH_DELAY_MS = 150;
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
  /** A transcript that was just closed. */
  const [left, setLeft] = useState<number>();
  const [removing, setRemoving] = useState<Job>();
  const [dragging, setDragging] = useState(false);
  const [query, setQuery] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const jobs = list?.jobs ?? [];
  const busy = jobs.some((job) => isActive(job) || job.labelling);
  const found = useSearch(query, jobs);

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

  // Back to the row it was opened from, for the keyboard and screen readers.
  useEffect(() => {
    if (left === undefined) return;
    const row = document.getElementById(`job-${left}`);
    (row?.querySelector("button") ?? heading.current)?.focus();
    setLeft(undefined);
  }, [left]);

  const opened = jobs.find((job) => job.id === openId);
  if (opened)
    return (
      <Transcript
        key={opened.id}
        job={opened}
        onChange={setList}
        onBack={() => {
          setOpenId(undefined);
          setLeft(opened.id);
        }}
      />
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
        {list?.tier && (
          <div className="flex gap-2">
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
        )}
      </header>

      {list && (list.tier || jobs.length > 0) && (
        <div className="flex flex-wrap items-center gap-2">
          {(jobs.length > 0 || query) && (
            <div className="relative min-w-52 flex-1">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-subtle"
              />
              <Input
                type="search"
                aria-label="Search names and text"
                placeholder="Search"
                className="w-full pl-8"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && setQuery("")}
              />
            </div>
          )}
          {list.tier && (
            <section
              aria-label="Options for new files and recordings"
              className="flex flex-wrap gap-2"
            >
              <Select
                aria-label="Model"
                className="w-auto"
                value={list.tier}
                onChange={(e) => choose({ tier: e.target.value as Tier })}
              >
                {(installed.length ? installed : [list.tier]).map((tier) => (
                  <option key={tier} value={tier}>
                    {TIERS[tier].name}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="Spoken language"
                className="w-50"
                value={settings.language ?? ""}
                onChange={(e) => choose({ language: e.target.value || null })}
              >
                <option value="">Detect language</option>
                {LANGUAGES.map(({ code, name }) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
              </Select>
            </section>
          )}
        </div>
      )}

      <SupportPrompt product="Unmetered Transcribe" />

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
            <div className="flex flex-col gap-5">
              <p
                role="status"
                className={found?.size === 0 ? "text-muted" : "sr-only"}
              >
                {found &&
                  (found.size === 0
                    ? "Nothing found. Try other words."
                    : `${found.size} found`)}
              </p>
              {byDay(found ? jobs.filter((j) => found.has(j.id)) : jobs).map(
                ([day, group]) => (
                  <section key={day} aria-label={day}>
                    <h2 className="mb-1 text-[12px] font-medium text-subtle">
                      {day}
                    </h2>
                    <ul className="-mx-2.5">
                      {group.map((job) => (
                        <JobRow
                          key={job.id}
                          job={job}
                          excerpt={found?.get(job.id)}
                          mark={found ? query.trim() : ""}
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
                  </section>
                ),
              )}
            </div>
          ) : (
            <div className="grid flex-1 place-items-center">
              {list.tier ? (
                <EmptyState
                  icon={<AudioLines />}
                  title="Your transcripts will appear here"
                >
                  Record, or drop audio and video here. Everything stays on this
                  PC.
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

/** Looks for the words once typing pauses. `undefined` when not searching. */
function useSearch(query: string, jobs: Job[]) {
  const [found, setFound] = useState<Map<number, string>>();
  const words = query.trim();
  // New, finished and deleted rows can change the result.
  const rows = jobs.map((j) => `${j.id}${j.status}`).join();
  useEffect(() => {
    if (!words) return;
    let current = true;
    const timer = setTimeout(() => {
      searchJobs(words).then(
        (matches) =>
          current && setFound(new Map(matches.map((m) => [m.id, m.excerpt]))),
        () => undefined,
      );
    }, SEARCH_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [words, rows]);
  return words ? found : undefined;
}

/** Keeps the order, newest first. */
function byDay(jobs: Job[]) {
  const days = new Map<string, Job[]>();
  for (const job of jobs) {
    const day = dayName(job.id);
    days.set(day, [...(days.get(day) ?? []), job]);
  }
  return [...days];
}

/** Shows where the searched words are. */
function Marked({ text, mark }: { text: string; mark: string }) {
  const at = mark ? text.toLowerCase().indexOf(mark.toLowerCase()) : -1;
  if (at < 0) return text;
  const end = at + mark.length;
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded-sm bg-[var(--accent-soft)] text-fg">
        {text.slice(at, end)}
      </mark>
      {text.slice(end)}
    </>
  );
}

function JobRow({
  job,
  excerpt,
  mark,
  onOpen,
  onCancel,
  onRetry,
  onRemove,
}: {
  job: Job;
  /** The words around a match. */
  excerpt?: string;
  mark: string;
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
  const state = describe(job);

  return (
    <li
      aria-labelledby={nameId}
      className={cn(
        "group relative flex items-center gap-3 rounded-md px-2.5 py-1.5",
        canOpen && "hover:bg-hover",
      )}
    >
      <div className="min-w-0 flex-1">
        <p id={nameId} className="truncate text-[13px]">
          {canOpen ? (
            // Its click area covers the whole row.
            <button
              type="button"
              onClick={onOpen}
              className="max-w-full truncate outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-[var(--ring)]"
            >
              <Marked text={job.name} mark={mark} />
            </button>
          ) : (
            <Marked text={job.name} mark={mark} />
          )}
        </p>
        {excerpt && (
          <p className="truncate text-[12.5px] text-muted">
            <Marked text={excerpt} mark={mark} />
          </p>
        )}
        {state && (
          <p
            className={cn(
              "tabular text-[12px] text-subtle",
              job.status === "failed" && "text-danger",
            )}
          >
            {state}
          </p>
        )}
        {job.status === "running" && (
          <Progress
            className="my-1"
            label={`Transcribing ${job.name}`}
            value={progress}
          />
        )}
      </div>
      {job.status === "done" && (
        <p className="tabular flex shrink-0 gap-2 text-right text-[12px] text-subtle">
          <span>{timeOfDay(job.id)}</span>
          <span className="min-w-14">
            {job.durationMs !== null && clock(job.durationMs)}
          </span>
        </p>
      )}
      <div className="relative flex shrink-0 gap-1.5">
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
            // Quiet until the row is in use. Touch screens always show it.
            className="group-focus-within:opacity-100 group-hover:opacity-100 pointer-fine:opacity-0"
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

/** What there is to say besides the name, time and length. */
function describe(job: Job) {
  if (job.labelling) return "Labelling speakers";
  switch (job.status) {
    case "queued":
      return "Waiting";
    case "cancelled":
      return job.message ?? "Cancelled";
    case "running": {
      // Loading a large model takes a few seconds.
      if (job.durationMs === null && job.positionMs === 0) return "Starting";
      const position = clock(job.positionMs);
      const length = job.durationMs !== null && clock(job.durationMs);
      return `${length ? `${position} of ${length}` : position} · ${device(job)}`;
    }
    default:
      return job.message;
  }
}

export const device = (job: Job) =>
  job.gpu ??
  (job.fellBack ? "Processor (the graphics card failed)" : "Processor");
