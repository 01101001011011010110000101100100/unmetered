import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  Label,
  Progress,
  Select,
  Spinner,
  Tip,
  useToast,
} from "@unmetered/ui";
import { size } from "@unmetered/ui/model-card";
import { clock, dayName } from "@unmetered/ui/time";
import {
  ChevronDown,
  Download,
  FileText,
  ListMusic,
  Pause,
  Pencil,
  Play,
  Speech as SpeechIcon,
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
  deleteSpeech,
  errorText,
  getSpeeches,
  resumeSpeech,
  saveSpeech,
  speak,
  speechText,
  stopSpeech,
  type Choice,
  type Format,
  type Model,
  type Speech,
  type Voice,
} from "../api";
import type { Section } from "../books/text";
import { ChooseSections } from "../ChooseSections";
import { languages, MAX_CHARS, MODELS } from "../labels";
import { BOOK_FILES, readBook } from "../openBook";
import { PartsDialog } from "../PartsDialog";
import type { Player } from "../sound";
import { VoiceList } from "../Voices";

const SPEEDS = [0.8, 0.9, 1, 1.1, 1.25, 1.5];
const EMOTIONS = [
  { value: 0.25, label: "Calm" },
  { value: 0.5, label: "Normal" },
  { value: 0.75, label: "Strong" },
  { value: 1, label: "Very strong" },
];
/** Also checked by the app. */
const MAX_DIRECTIONS = 300;

/** What is being prepared. Kept while other pages are open. */
export interface Draft extends Choice {
  text: string;
}

export function SpeakPage({
  draft,
  voices,
  models,
  speeches,
  player,
  onDraft,
  onSpeeches,
  onModels,
}: {
  draft: Draft;
  voices: Voice[];
  models: Model[];
  speeches: Speech[];
  player: Player;
  onDraft: (draft: Draft) => void;
  onSpeeches: (speeches: Speech[]) => void;
  onModels: () => void;
}) {
  const toast = useToast();
  const [picking, setPicking] = useState(false);
  const [starting, setStarting] = useState(false);
  const [opening, setOpening] = useState(false);
  const [book, setBook] = useState<{ name: string; sections: Section[] }>();
  const [parts, setParts] = useState<number>();
  const closeParts = useCallback(() => setParts(undefined), []);
  const file = useRef<HTMLInputElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);

  // The saved voice may no longer exist.
  const voice = voices.find((v) => v.id === draft.voice) ?? voices[0];
  const able = voice?.models.flatMap(
    (id) => models.find((m) => m.id === id) ?? [],
  );
  const ready = able?.filter((m) => m.installed) ?? [];
  const model =
    ready.find((m) => m.id === draft.model) ?? ready[0] ?? able?.[0];
  const busy = starting || speeches.some((s) => s.status === "running");
  const tooLong = draft.text.length > MAX_CHARS;
  const fail = (e: unknown) => toast({ tone: "error", title: errorText(e) });
  if (!voice || !model) return null;
  const english = model.languages.length === 0;
  const choice: Choice = {
    voice: voice.id,
    model: model.id,
    speed: draft.speed,
    directions: draft.directions,
    language:
      [draft.language, model.id === "languages" ? "en" : null].find(
        (code) => code && model.languages.includes(code),
      ) ?? null,
    emotion: draft.emotion,
  };

  const start = () => {
    setStarting(true);
    // The new speech plays by itself, unless something else is playing.
    if (player.sound.name?.startsWith("sample-")) player.close();
    void speak(draft.text, choice)
      .then(onSpeeches, fail)
      .finally(() => setStarting(false));
  };
  const open = (chosen: File | undefined) => {
    if (!chosen) return;
    setOpening(true);
    void readBook(chosen)
      .then((sections) => {
        if (sections.length > 1) setBook({ name: chosen.name, sections });
        else onDraft({ ...draft, text: sections[0]?.text ?? "" });
      }, fail)
      .finally(() => setOpening(false));
  };
  const reuse = (s: Speech) =>
    void speechText(s.id).then((text) => {
      const { voice, model, speed, directions, language, emotion } = s;
      onDraft({ text, voice, model, speed, directions, language, emotion });
      editor.current?.focus();
    }, fail);
  const remove = (s: Speech) => {
    if (player.sound.name === String(s.id)) player.close();
    void deleteSpeech(s.id).then(onSpeeches, fail);
  };
  const save = (s: Speech, format: Format) =>
    void saveSpeech(s.id, format).then(
      (saved) => saved && toast({ tone: "success", title: "Saved" }),
      fail,
    );

  const shown = speeches.find((s) => s.id === parts);
  const days = new Map<string, Speech[]>();
  for (const s of speeches) {
    const day = dayName(s.id);
    days.set(day, [...(days.get(day) ?? []), s]);
  }

  return (
    <>
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-[20px] font-semibold">Speak</h1>
        <Button
          aria-busy={opening}
          onClick={() => !opening && file.current?.click()}
        >
          {opening ? <Spinner /> : <FileText aria-hidden="true" />}
          Upload TXT, PDF or EPUB
        </Button>
        <input
          ref={file}
          type="file"
          accept={BOOK_FILES}
          hidden
          onChange={(e) => {
            open(e.target.files?.[0]);
            e.target.value = ""; // so the same file can be opened again
          }}
        />
      </header>

      <section
        aria-label="New speech"
        className="rounded-lg border border-line bg-surface"
      >
        <button
          type="button"
          onClick={() => setPicking(true)}
          className="flex w-full items-center gap-3 rounded-t-lg border-b border-line px-4 py-3 text-left hover:bg-hover"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-semibold">
              <span className="sr-only">Voice: </span>
              {voice.name}
            </span>
            <span className="block truncate text-[12.5px] text-muted">
              {voice.about}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-1 text-[12.5px] text-muted">
            Change voice <ChevronDown className="size-4" aria-hidden="true" />
          </span>
        </button>
        <textarea
          ref={editor}
          aria-label="Text to speak"
          aria-describedby={tooLong ? "too-long" : undefined}
          aria-invalid={tooLong}
          rows={6}
          value={draft.text}
          onChange={(e) => onDraft({ ...draft, text: e.target.value })}
          placeholder={
            english ? "Type or paste English text" : "Type or paste text"
          }
          className="block w-full resize-y bg-transparent px-4 py-3 text-[14px] leading-relaxed placeholder:text-subtle focus-visible:-outline-offset-2"
        />
        {tooLong && (
          <p
            id="too-long"
            role="alert"
            className="px-4 pb-3 text-[12.5px] text-danger"
          >
            This text has {draft.text.length.toLocaleString("en")} characters.
            At most {MAX_CHARS.toLocaleString("en")} can be spoken at once.
          </p>
        )}
        <div className="flex flex-wrap items-end justify-between gap-3 border-t border-line px-4 py-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-end gap-3">
            {ready.length > 1 && (
              <Field id="model" label="Model">
                <Select
                  id="model"
                  className="w-52"
                  value={model.id}
                  onChange={(e) => {
                    const next = ready.find((m) => m.id === e.target.value);
                    if (next) onDraft({ ...draft, model: next.id });
                  }}
                >
                  {ready.map((m) => (
                    <option key={m.id} value={m.id}>
                      {MODELS[m.id].name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {model.id === "small" && (
              <Field id="speed" label="Speed">
                <Select
                  id="speed"
                  className="w-32"
                  value={draft.speed}
                  onChange={(e) =>
                    onDraft({ ...draft, speed: Number(e.target.value) })
                  }
                >
                  {SPEEDS.map((speed) => (
                    <option key={speed} value={speed}>
                      {speed === 1 ? "Normal" : `${speed}×`}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {!english && (
              <Field id="language" label="Language">
                <Select
                  id="language"
                  className="w-48"
                  value={choice.language ?? ""}
                  onChange={(e) =>
                    onDraft({ ...draft, language: e.target.value || null })
                  }
                >
                  {model.id !== "languages" && (
                    <option value="">Detect language</option>
                  )}
                  {languages(model.languages).map(({ code, name }) => (
                    <option key={code} value={code}>
                      {name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {model.id === "expressive" && (
              <Field id="directions" label="How to say it" wide>
                <Input
                  id="directions"
                  maxLength={MAX_DIRECTIONS}
                  value={draft.directions}
                  onChange={(e) =>
                    onDraft({ ...draft, directions: e.target.value })
                  }
                  placeholder="Optional: calm, excited, whispering"
                />
              </Field>
            )}
            {model.id === "languages" && (
              <Field id="emotion" label="Emotion">
                <Select
                  id="emotion"
                  className="w-32"
                  value={draft.emotion}
                  onChange={(e) =>
                    onDraft({ ...draft, emotion: Number(e.target.value) })
                  }
                >
                  {EMOTIONS.map(({ value, label }) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
          {model.installed ? (
            <Button
              variant="primary"
              disabled={!draft.text.trim() || tooLong || busy}
              onClick={start}
            >
              <SpeechIcon aria-hidden="true" />
              Speak
            </Button>
          ) : (
            <Button variant="primary" onClick={onModels}>
              <Download aria-hidden="true" />
              Get {MODELS[model.id].name} ({size(model.bytes)})
            </Button>
          )}
        </div>
      </section>

      {[...days].map(([day, list]) => (
        <section key={day} aria-label={day}>
          <h2 className="mb-1 text-[12.5px] text-muted">{day}</h2>
          <ul className="divide-y divide-[var(--border)]">
            {list.map((s) => (
              <Row
                key={s.id}
                speech={s}
                player={player}
                busy={busy}
                onStop={() => void stopSpeech(s.id).then(onSpeeches, fail)}
                onResume={() => {
                  if (player.sound.name === String(s.id)) player.close();
                  void resumeSpeech(s.id).then(onSpeeches, fail);
                }}
                onParts={() => setParts(s.id)}
                onSave={(format) => save(s, format)}
                onReuse={() => reuse(s)}
                onDelete={() => remove(s)}
              />
            ))}
          </ul>
        </section>
      ))}

      {book && (
        <ChooseSections
          {...book}
          onClose={() => setBook(undefined)}
          onChosen={() => editor.current?.focus()}
          onChoose={(text) => {
            onDraft({ ...draft, text });
            setBook(undefined);
          }}
        />
      )}
      {shown && (
        <PartsDialog
          speech={shown}
          player={player}
          busy={busy}
          onChanged={() => void getSpeeches().then(onSpeeches, fail)}
          onClose={closeParts}
        />
      )}

      <Dialog open={picking} onOpenChange={setPicking}>
        <DialogContent
          title="Choose a voice"
          className="w-[min(560px,calc(100vw-32px))]"
        >
          <div className="flex min-h-0 flex-col gap-3 p-4">
            <VoiceList
              voices={voices}
              installed={models.filter((m) => m.installed).map((m) => m.id)}
              player={player}
              action="Choose"
              selected={voice.id}
              onUse={(next) => {
                onDraft({ ...draft, voice: next.id });
                setPicking(false);
              }}
            />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Field({
  id,
  label,
  wide,
  children,
}: {
  id: string;
  label: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cn("flex flex-col gap-1.5", wide && "min-w-52 flex-1")}>
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

function timeLeft(ms: number) {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "Less than a minute";
  if (minutes < 60) return `About ${minutes} min`;
  return `About ${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function Row({
  speech,
  player,
  busy,
  onStop,
  onResume,
  onParts,
  onSave,
  onReuse,
  onDelete,
}: {
  speech: Speech;
  player: Player;
  busy: boolean;
  onStop: () => void;
  onResume: () => void;
  onParts: () => void;
  onSave: (format: Format) => void;
  onReuse: () => void;
  onDelete: () => void;
}) {
  const { excerpt, status, progress } = speech;
  const row = useRef<HTMLLIElement>(null);
  const before = useRef(status);
  useEffect(() => {
    // The button that was just pressed is gone, such as "Stop".
    if (before.current !== status && document.activeElement === document.body)
      row.current?.focus({ preventScroll: true });
    before.current = status;
  }, [status]);
  const name = String(speech.id);
  const loaded = player.sound.name === name;
  const playing = loaded && player.sound.playing;

  if (status === "running")
    return (
      <li
        ref={row}
        tabIndex={-1}
        className="flex items-center gap-3 py-3 outline-none"
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px]">{excerpt}</p>
          <Progress
            className="mt-2"
            label={progress === null ? "Loading the voice" : "Making the sound"}
            value={progress ?? undefined}
          />
          <p className="tabular mt-1.5 text-[12px] text-subtle">
            {[
              speech.voiceName,
              ...(speech.durationMs
                ? [`${clock(speech.durationMs)} made`]
                : []),
              ...(speech.remainingMs === null
                ? []
                : [`${timeLeft(speech.remainingMs)} left`]),
            ].join(" · ")}
          </p>
        </div>
        <Button size="sm" onClick={onStop}>
          Stop
        </Button>
      </li>
    );

  const details = [
    speech.voiceName,
    ...(speech.model !== "small" || speech.speed === 1
      ? []
      : [`${speech.speed}×`]),
    ...(speech.model === "expressive" && speech.directions
      ? [speech.directions]
      : []),
    clock(speech.durationMs),
    ...(status === "stopped"
      ? [`Stopped at ${Math.floor((progress ?? 0) * 100)}%`]
      : []),
  ];
  const playable = status !== "failed" && speech.durationMs > 0;
  return (
    <li
      ref={row}
      tabIndex={-1}
      className="flex flex-wrap items-center gap-x-3 py-2 outline-none"
    >
      {playable && (
        <Button
          size="icon"
          aria-label={playing ? "Pause" : "Play"}
          onClick={() =>
            playing
              ? player.pause()
              : loaded
                ? player.resume()
                : player.play(name)
          }
        >
          {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
        </Button>
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px]">{excerpt}</p>
        {speech.message && (
          <p role="alert" className="text-[12px] text-danger">
            {speech.message}
          </p>
        )}
        {status !== "failed" && (
          <p className="tabular truncate text-[12px] text-subtle">
            {details.join(" · ")}
          </p>
        )}
        {speech.skipped && (
          <p className="text-[12px] text-warning">
            Some characters were left out, as this voice reads English.
          </p>
        )}
        {speech.fellBack && (
          <p className="text-[12px] text-warning">
            The graphics card failed, so the processor was used.
          </p>
        )}
      </div>
      <div className="flex items-center">
        {status === "stopped" && (
          <Button size="sm" className="mr-1" disabled={busy} onClick={onResume}>
            Continue
          </Button>
        )}
        {playable && speech.pieces > 0 && (
          <Tip label="See the parts, to play from one or correct it">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Parts"
              onClick={onParts}
            >
              <ListMusic aria-hidden="true" />
            </Button>
          </Tip>
        )}
        {playable && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label="Save sound">
                <Download aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => onSave("mp3")}>
                Save as MP3 (small)
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onSave("wav")}>
                Save as WAV (best quality)
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <Tip label="Copy this text and its voice to the box above, to change or reuse">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Use this text again"
            onClick={onReuse}
          >
            <Pencil aria-hidden="true" />
          </Button>
        </Tip>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Delete"
          onClick={onDelete}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </div>
      {loaded && player.sound.length > 0 && (
        <div className="flex w-full items-center gap-2 pt-1.5">
          <input
            type="range"
            aria-label="Position"
            aria-valuetext={clock(player.sound.seconds * 1000)}
            min={0}
            max={player.sound.length}
            step="any"
            value={player.sound.seconds}
            onChange={(e) => player.seek(Number(e.target.value))}
            onKeyDown={(e) => {
              const by = { ArrowLeft: -5, ArrowRight: 5 }[e.key];
              if (!by) return;
              e.preventDefault();
              const to = player.sound.seconds + by;
              player.seek(Math.min(player.sound.length, Math.max(0, to)));
            }}
            className="h-5 min-w-0 flex-1 cursor-pointer accent-[var(--ring)]"
          />
          <span className="tabular shrink-0 text-[12px] text-muted">
            {clock(player.sound.seconds * 1000)} / {clock(speech.durationMs)}
          </span>
        </div>
      )}
    </li>
  );
}
