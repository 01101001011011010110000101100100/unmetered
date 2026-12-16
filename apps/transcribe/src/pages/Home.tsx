import {
  Button,
  cn,
  ConfirmDialog,
  EmptyState,
  Input,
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
  Search,
  Trash2,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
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
  searchJobs,
  setOptions,
  type Job,
  type Jobs,
  type Settings,
  type Tier,
} from "../api";
import {
  clock,
  dayName,
  languageName,
  LANGUAGES,
  TIERS,
  timeOfDay,
} from "../labels";
import type { RecordingControl } from "../recording";
import { Transcript } from "./Transcript";

const POLL_MS = 500;
const SEARCH_DELAY_MS = 150;
/** A shorter list is seen at a glance. */
const SEARCH_FROM = 5;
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
  const [query, setQuery] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const jobs = list?.jobs ?? [];
  const busy = jobs.some(isActive);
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

  const opened = jobs.find((job) => job.id === openId);
  if (opened)
    return (
      <Transcript
        key={opened.id}
        job={opened}
        onBack={() => setOpenId(undefined)}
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
      </header>

      {list?.tier && (
        <div className="flex flex-col gap-3">
          <div className="grid gap-3 sm:auto-cols-fr sm:grid-flow-col">
            {!recordingNow && (
              <BigButton
                primary
                icon={<Mic />}
                title="Record"
                detail="Speak into your microphone"
                disabled={recording.busy}
                onClick={() => void recording.start()}
              />
            )}
            <BigButton
              icon={<FilePlus2 />}
              title="Add files"
              detail="Choose or drop audio and video"
              onClick={() => run(pickFiles())}
            />
          </div>
          <section
            aria-label="Options for new files and recordings"
            className="flex flex-wrap items-center gap-x-5 gap-y-2"
          >
            <div className="flex items-center gap-2">
              <Label htmlFor="tier">Model</Label>
              <Select
                id="tier"
                className="h-7 w-auto text-[12.5px]"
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
            <div className="flex items-center gap-2">
              <Label htmlFor="language">Spoken language</Label>
              <Select
                id="language"
                className="h-7 w-56 text-[12.5px]"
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
              {(jobs.length >= SEARCH_FROM || query) && (
                <div className="relative">
                  <Search
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-subtle"
                  />
                  <Input
                    type="search"
                    aria-label="Search names and text"
                    placeholder="Search names and text"
                    className="w-full pl-8"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => e.key === "Escape" && setQuery("")}
                  />
                </div>
              )}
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
                    <h2 className="mb-1.5 text-[12px] font-medium text-subtle">
                      {day}
                    </h2>
                    <ul className="divide-y divide-[var(--border)] rounded-lg border border-line bg-surface">
                      {group.map((job) => (
                        <JobRow
                          key={job.id}
                          job={job}
                          text={found?.get(job.id) ?? job.preview}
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

function BigButton({
  icon,
  title,
  detail,
  primary,
  disabled,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  detail: string;
  primary?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  const id = useId();
  return (
    <button
      type="button"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-detail`}
      disabled={disabled}
      onClick={onClick}
      className="flex items-center gap-3.5 rounded-lg border border-control bg-surface p-4 text-left transition-colors hover:bg-hover disabled:opacity-45"
    >
      <span
        aria-hidden="true"
        className={cn(
          "grid size-11 shrink-0 place-items-center rounded-full [&_svg]:size-5",
          primary
            ? "bg-[var(--accent)] text-[var(--on-accent)]"
            : "bg-elevated text-fg",
        )}
      >
        {icon}
      </span>
      <span className="min-w-0">
        <span id={`${id}-title`} className="block text-[14px] font-semibold">
          {title}
        </span>
        <span id={`${id}-detail`} className="block text-[12.5px] text-muted">
          {detail}
        </span>
      </span>
    </button>
  );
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
  text,
  mark,
  onOpen,
  onCancel,
  onRetry,
  onRemove,
}: {
  job: Job;
  /** The first words, or those around a match. */
  text: string;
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

  return (
    <li
      aria-labelledby={nameId}
      className={cn(
        "relative flex items-center gap-3 px-4 py-3 first:rounded-t-lg last:rounded-b-lg",
        canOpen && "hover:bg-hover",
      )}
    >
      <div className="min-w-0 flex-1">
        <p id={nameId} className="truncate text-[13px] font-medium">
          {canOpen ? (
            // Its click area covers the whole row.
            <button
              type="button"
              onClick={onOpen}
              className="max-w-full truncate outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-[var(--ring)]"
            >
              <Marked text={job.name} mark={mark} />
            </button>
          ) : (
            <Marked text={job.name} mark={mark} />
          )}
        </p>
        {text && (
          <p className="mt-0.5 line-clamp-2 text-[12.5px] break-words text-muted">
            <Marked text={text} mark={mark} />
          </p>
        )}
        <p
          className={cn(
            "tabular mt-0.5 text-[12px] text-subtle",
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
          // The name of a recording says when it was made.
          !job.recorded && timeOfDay(job.id),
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
