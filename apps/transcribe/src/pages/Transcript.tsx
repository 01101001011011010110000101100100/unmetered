import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  recordSuccessfulUse,
  Spinner,
  useToast,
} from "@unmetered/ui";
import { ArrowLeft, ChevronDown, CircleAlert, Copy } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  editSegment,
  errorText,
  exportRecording,
  exportTranscript,
  getTranscript,
  getTranscriptText,
  type Format,
  type Job,
  type Segment,
} from "../api";
import { clock } from "../labels";

const POLL_MS = 1000;
const FORMATS: { format: Format; label: string }[] = [
  { format: "txt", label: "Plain text (TXT)" },
  { format: "srt", label: "Subtitles (SRT)" },
  { format: "vtt", label: "Web subtitles (VTT)" },
];

export function Transcript({ job, onBack }: { job: Job; onBack: () => void }) {
  const toast = useToast();
  const [segments, setSegments] = useState<Segment[]>();
  const [loadError, setLoadError] = useState<string>();
  const heading = useRef<HTMLHeadingElement>(null);
  const { id, status } = job;
  const fail = (e: unknown) => toast({ tone: "error", title: errorText(e) });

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
  }, [refresh, status]);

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
  const edit = async (index: number, text: string) => {
    try {
      await editSegment(id, index, text);
      await refresh();
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  };
  const empty = !segments?.length;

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
          <h1
            ref={heading}
            tabIndex={-1}
            className="min-w-0 break-words text-[20px] font-semibold outline-none"
          >
            {job.name}
          </h1>
          <div className="flex gap-2">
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
          {status === "running"
            ? "Still transcribing. New text appears here."
            : status === "done" && !empty
              ? "Select a section to correct it. Changes are saved automatically."
              : job.message}
        </p>
      </header>

      {segments ? (
        <ol className="flex flex-col">
          {segments.map((segment, index) => (
            <Section
              // Sections are only ever added at the end.
              key={index}
              segment={segment}
              onEdit={
                status === "done" ? (text) => edit(index, text) : undefined
              }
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
    </>
  );
}

function Section({
  segment,
  onEdit,
}: {
  segment: Segment;
  /** Resolves to false when the change could not be saved. */
  onEdit?: (text: string) => Promise<boolean>;
}) {
  const text = segment.text.trim();
  const [draft, setDraft] = useState<string>();
  const button = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const saving = useRef(false);
  const editing = draft !== undefined;

  useEffect(() => {
    if (editing || !returnFocus.current) return;
    returnFocus.current = false;
    button.current?.focus();
  }, [editing]);

  const finish = async () => {
    if (draft === undefined || saving.current) return;
    saving.current = true;
    // After a failed save the text stays open, so nothing typed is lost.
    if (draft.trim() === text || (await onEdit?.(draft))) setDraft(undefined);
    saving.current = false;
  };

  return (
    // Long transcripts stay fast because hidden rows are not laid out.
    <li className="grid grid-cols-[3.75rem_minmax(0,1fr)] gap-2 [contain-intrinsic-size:auto_2.25rem] [content-visibility:auto]">
      <span className="tabular py-1.5 text-[12px] leading-[21px] text-subtle">
        {clock(segment.startMs)}
      </span>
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
    </li>
  );
}
