import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  cn,
  EmptyState,
  Progress,
  recordSuccessfulUse,
  Spinner,
  useToast,
} from "@unmetered/ui";
import {
  ArrowLeft,
  ChevronDown,
  CircleAlert,
  Copy,
  Play,
  UserRound,
  UsersRound,
} from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import {
  cancelJob,
  clearSpeakers,
  editSegment,
  errorText,
  exportRecording,
  exportTranscript,
  getTranscript,
  getTranscriptText,
  labelSpeakers,
  renameSpeaker,
  setSpeaker,
  type Format,
  type Job,
  type Jobs,
  type Segment,
} from "../api";
import { clock, languageName, TIERS } from "../labels";
import { Player } from "../Player";
import { LabelDialog, RenameDialog, SpeakerMenu } from "../speakers";

const POLL_MS = 1000;
const FORMATS: { format: Format; label: string }[] = [
  { format: "txt", label: "Plain text (TXT)" },
  { format: "srt", label: "Subtitles (SRT)" },
  { format: "vtt", label: "Web subtitles (VTT)" },
];

export function Transcript({
  job,
  onChange,
  onBack,
}: {
  job: Job;
  /** The list changed along with the transcript. */
  onChange: (jobs: Jobs) => void;
  onBack: () => void;
}) {
  const toast = useToast();
  const [segments, setSegments] = useState<Segment[]>();
  const [loadError, setLoadError] = useState<string>();
  const heading = useRef<HTMLHeadingElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  /** The section being played. */
  const [current, setCurrent] = useState(-1);
  const [broken, setBroken] = useState(false);
  const { id, status, speakers, labelling } = job;
  const isLabelling = labelling !== null;
  const [asking, setAsking] = useState(false);
  const [renaming, setRenaming] = useState<number>();
  const playable = job.sound && !broken;
  const fail = useCallback(
    (e: unknown) => toast({ tone: "error", title: errorText(e) }),
    [toast],
  );

  useEffect(() => heading.current?.focus(), []);

  const refresh = useCallback(
    () =>
      getTranscript(id).then(setSegments, (e) => setLoadError(errorText(e))),
    [id],
  );
  // Also runs when the status changes, which brings in the last sentences.
  useEffect(() => {
    void refresh();
    if (status !== "running") return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
    // Labels arrive all at once, and can split sections.
  }, [refresh, status, isLabelling]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(await getTranscriptText(id));
      toast({ tone: "success", title: "Copied" });
      void recordSuccessfulUse();
    } catch (e) {
      fail(typeof e === "string" ? e : "The text could not be copied.");
    }
  };
  const save = (saving: Promise<boolean>) =>
    void saving.then((saved) => {
      if (!saved) return;
      toast({ tone: "success", title: "Saved" });
      void recordSuccessfulUse();
    }, fail);
  // These stay the same, so that playing does not redraw every section.
  const edit = useCallback(
    async (index: number, text: string) => {
      try {
        await editSegment(id, index, text);
        await refresh();
        return true;
      } catch (e) {
        fail(e);
        return false;
      }
    },
    [fail, id, refresh],
  );
  /** Resolves to false after a failure, which is shown. */
  const apply = useCallback(
    async (change: Promise<Jobs>) => {
      try {
        onChange(await change);
        await refresh();
        return true;
      } catch (e) {
        fail(e);
        return false;
      }
    },
    [fail, onChange, refresh],
  );
  const choose = useCallback(
    (first: number, last: number, speaker: number | null) =>
      void apply(setSpeaker(id, first, last, speaker)),
    [apply, id],
  );
  const play = useCallback((ms: number) => {
    if (!audio.current) return;
    audio.current.currentTime = ms / 1000;
    audio.current.play().catch(() => undefined); // the player reports it
  }, []);
  const follow = (ms: number) =>
    setCurrent(
      // Seeking can end just before the requested time.
      (segments?.filter((s) => s.startMs <= ms + 20).length ?? 0) - 1,
    );
  const empty = !segments?.length;
  const editable = status === "done" && !isLabelling;

  return (
    <>
      <header className="flex flex-col gap-3">
        <Button
          size="sm"
          variant="ghost"
          className="-ml-2.5 self-start"
          onClick={onBack}
        >
          <ArrowLeft aria-hidden="true" />
          All files
        </Button>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1
              ref={heading}
              tabIndex={-1}
              className="break-words text-[20px] font-semibold outline-none"
            >
              {job.name}
            </h1>
            <p className="tabular text-[12px] text-subtle">
              {[
                job.durationMs !== null && clock(job.durationMs),
                job.language && languageName(job.language),
                `${TIERS[job.tier].name} model`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {status === "done" &&
              !empty &&
              job.sound &&
              (speakers.length > 0 ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" disabled={isLabelling}>
                      <UsersRound aria-hidden="true" />
                      Speakers
                      <ChevronDown aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => setAsking(true)}>
                      Label again
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => void apply(clearSpeakers(id))}
                    >
                      Remove labels
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : (
                <Button
                  size="sm"
                  disabled={isLabelling}
                  onClick={() => setAsking(true)}
                >
                  <UsersRound aria-hidden="true" />
                  Label speakers
                </Button>
              ))}
            <Button size="sm" disabled={empty} onClick={() => void copy()}>
              <Copy aria-hidden="true" />
              Copy
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={
                    job.recorded
                      ? status === "running" || status === "queued"
                      : empty || status !== "done"
                  }
                >
                  Save as
                  <ChevronDown aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {FORMATS.map(({ format, label }) => (
                  <DropdownMenuItem
                    key={format}
                    disabled={empty}
                    onSelect={() => save(exportTranscript(id, format))}
                  >
                    {label}
                  </DropdownMenuItem>
                ))}
                {job.recorded && (
                  <DropdownMenuItem onSelect={() => save(exportRecording(id))}>
                    Sound (WAV)
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        <p role="status" className="text-[12.5px] text-muted">
          {job.message && status === "done" && !empty && (
            <span className="mb-1 block text-fg">{job.message}</span>
          )}
          {status === "running"
            ? "Still transcribing. New text appears here."
            : labelling
              ? labelling.running
                ? "Listening for who speaks when. You can correct the text afterwards."
                : "The speakers are labelled as soon as another file is done."
              : status === "done" && !empty
                ? `${playable ? "Click a time to listen from there, or the text to correct it." : "Click the text to correct it."} Changes are saved automatically.`
                : job.message}
        </p>
        {labelling && (
          <div className="flex items-center gap-3">
            <Progress
              className="min-w-0 flex-1"
              label="Labelling speakers"
              value={
                labelling.running && job.durationMs
                  ? Math.min(1, labelling.positionMs / job.durationMs)
                  : undefined
              }
            />
            <Button size="sm" onClick={() => void apply(cancelJob(id))}>
              Cancel
            </Button>
          </div>
        )}
        {job.speakersMessage && (
          <p role="alert" className="text-[12.5px] text-danger">
            {job.speakersMessage}
          </p>
        )}
      </header>

      {segments ? (
        <ol className="flex flex-col">
          {segments.map((segment, index) => (
            <Section
              // Sections are only ever added at the end.
              key={index}
              index={index}
              segment={segment}
              current={index === current}
              names={speakers}
              // Where the same person starts and stops speaking.
              starts={segments[index - 1]?.speaker !== segment.speaker}
              until={lastOf(segments, index)}
              onSpeaker={editable ? choose : undefined}
              onRename={setRenaming}
              onEdit={editable ? edit : undefined}
              onPlay={playable ? play : undefined}
            />
          ))}
        </ol>
      ) : loadError ? (
        <EmptyState
          icon={<CircleAlert />}
          tone="error"
          title="The transcript could not be opened"
        >
          {loadError}
        </EmptyState>
      ) : (
        <div className="grid flex-1 place-items-center">
          <Spinner label="Opening the transcript" />
        </div>
      )}
      {playable ? (
        <Player
          id={id}
          audio={audio}
          onTime={follow}
          onBroken={() => setBroken(true)}
        />
      ) : (
        <p className="text-[12px] text-subtle">
          {broken
            ? "The sound can't be played here. The file was moved, or its type is not supported by the player."
            : "To listen here, add the file again. Older transcripts don't know where their sound is."}
        </p>
      )}
      <LabelDialog
        open={asking}
        again={speakers.length > 0}
        onOpenChange={setAsking}
        onStart={(people) => void apply(labelSpeakers(id, people))}
      />
      <RenameDialog
        name={renaming === undefined ? undefined : speakers[renaming]}
        onClose={() => setRenaming(undefined)}
        onRename={(name) =>
          renaming === undefined
            ? Promise.resolve(true)
            : apply(renameSpeaker(id, renaming, name))
        }
      />
    </>
  );
}

/** The last section of what one person says without a break. */
function lastOf(segments: Segment[], index: number) {
  const { speaker } = segments[index] ?? {};
  if (speaker === undefined || segments[index - 1]?.speaker === speaker)
    return index; // only needed for the first one
  let last = index;
  while (segments[last + 1]?.speaker === speaker) last++;
  return last;
}

const Section = memo(function Section({
  index,
  segment,
  current,
  names,
  starts,
  until,
  onSpeaker,
  onRename,
  onEdit,
  onPlay,
}: {
  index: number;
  segment: Segment;
  /** Being played. */
  current: boolean;
  /** The people who speak. */
  names: string[];
  /** Someone else spoke before. */
  starts: boolean;
  /** The last section before someone else speaks. */
  until: number;
  onSpeaker?: (first: number, last: number, speaker: number | null) => void;
  onRename: (speaker: number) => void;
  /** Resolves to false when the change could not be saved. */
  onEdit?: (index: number, text: string) => Promise<boolean>;
  onPlay?: (ms: number) => void;
}) {
  const text = segment.text.trim();
  const [draft, setDraft] = useState<string>();
  const button = useRef<HTMLButtonElement>(null);
  const row = useRef<HTMLLIElement>(null);
  const returnFocus = useRef(false);
  const saving = useRef(false);
  const editing = draft !== undefined;
  const { speaker } = segment;
  const name = speaker === undefined ? undefined : names[speaker];

  useEffect(() => {
    if (editing || !returnFocus.current) return;
    returnFocus.current = false;
    button.current?.focus();
  }, [editing]);

  useEffect(() => {
    // Scrolling away from something being typed would be worse.
    if (current && document.activeElement?.tagName !== "TEXTAREA")
      row.current?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const finish = async () => {
    if (draft === undefined || saving.current) return;
    saving.current = true;
    // After a failed save the text stays open, so nothing typed is lost.
    if (draft.trim() === text || (await onEdit?.(index, draft)))
      setDraft(undefined);
    saving.current = false;
  };

  return (
    // Long transcripts stay fast because hidden rows are not laid out.
    <li
      ref={row}
      aria-current={current || undefined}
      className={cn(
        // The margin keeps it clear of the player.
        "group/row grid scroll-my-20 grid-cols-[4.25rem_minmax(0,1fr)_auto] gap-x-1 rounded-md [contain-intrinsic-size:auto_2.25rem] [content-visibility:auto]",
        current && "bg-[var(--accent-soft)] forced-colors:outline",
        starts && name && index > 0 && "mt-3",
      )}
    >
      {starts && name !== undefined && speaker !== undefined && (
        <div className="col-start-2 -mb-1">
          {onSpeaker ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`${name}, change speaker`}
                  className="group flex max-w-full items-center gap-1 rounded-md px-2 py-1 text-[13px] font-semibold hover:bg-hover focus-visible:-outline-offset-2"
                >
                  <span className="truncate">{name}</span>
                  <ChevronDown
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-subtle opacity-60 group-hover:opacity-100"
                  />
                </button>
              </DropdownMenuTrigger>
              <SpeakerMenu
                names={names}
                speaker={speaker}
                title="Who says this part?"
                onChoose={(who) => onSpeaker(index, until, who)}
                onRename={() => onRename(speaker)}
              />
            </DropdownMenu>
          ) : (
            <p className="truncate px-2 py-1 text-[13px] font-semibold">
              {name}
            </p>
          )}
        </div>
      )}
      {onPlay ? (
        <button
          type="button"
          aria-label={`Play from ${clock(segment.startMs)}`}
          onClick={() => onPlay(segment.startMs)}
          className="group tabular col-start-1 flex items-center gap-1 self-start rounded-md px-1.5 py-1.5 text-[12px] leading-[21px] text-subtle hover:bg-hover hover:text-fg focus-visible:-outline-offset-2"
        >
          <Play
            aria-hidden="true"
            className="size-3 shrink-0 opacity-60 group-hover:opacity-100"
          />
          {clock(segment.startMs)}
        </button>
      ) : (
        <span className="tabular col-start-1 px-1.5 py-1.5 text-[12px] leading-[21px] text-subtle">
          {clock(segment.startMs)}
        </span>
      )}
      {editing ? (
        <textarea
          autoFocus
          aria-label={`Text at ${clock(segment.startMs)}`}
          value={draft}
          maxLength={5000}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void finish()}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              returnFocus.current = true;
              void finish();
            } else if (e.key === "Escape") {
              returnFocus.current = true;
              setDraft(undefined);
            }
          }}
          className="field-sizing-content resize-none rounded-md border border-control bg-surface px-2 py-[5px] text-[14px] leading-[21px] focus-visible:outline-offset-0"
        />
      ) : onEdit ? (
        <button
          ref={button}
          type="button"
          onClick={() => setDraft(text)}
          className="cursor-text rounded-md px-2 py-1.5 text-left text-[14px] leading-[21px] hover:bg-hover focus-visible:-outline-offset-2"
        >
          {text || <span className="text-subtle">(empty)</span>}
        </button>
      ) : (
        <p className="px-2 py-1.5 text-[14px] leading-[21px]">{text}</p>
      )}
      {/* One section alone, where the part has several. */}
      {name !== undefined &&
        speaker !== undefined &&
        onSpeaker &&
        !(starts && until === index) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={`Change speaker at ${clock(segment.startMs)}`}
                className="mt-1 grid size-6.5 place-items-center self-start rounded-md text-subtle group-hover/row:opacity-100 hover:bg-hover hover:text-fg focus-visible:opacity-100 focus-visible:-outline-offset-2 data-[state=open]:opacity-100 pointer-fine:opacity-0"
              >
                <UserRound aria-hidden="true" className="size-3.5" />
              </button>
            </DropdownMenuTrigger>
            <SpeakerMenu
              names={names}
              speaker={speaker}
              title="Who says this sentence?"
              onChoose={(who) => onSpeaker(index, index, who)}
            />
          </DropdownMenu>
        )}
    </li>
  );
});
