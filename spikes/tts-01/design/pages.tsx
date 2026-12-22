import {
  ChevronDown,
  Download,
  FileText,
  Mic,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Speech,
  Trash2,
  WandSparkles,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  Badge,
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
  Segmented,
  Select,
  SettingRow,
  ThemeSelect,
  type ThemeValue,
} from "../../../packages/ui/components";
import {
  LANGUAGES,
  MODELS,
  modelOf,
  size,
  VOICES,
  type ModelId,
  type Voice,
} from "./data";

interface Result {
  id: number;
  text: string;
  voice: string;
  length: string;
  /** Still being made. */
  progress?: number;
}

const EARLIER: Result[] = [
  {
    id: 2,
    text: "Welcome back. Today we look at how glaciers move.",
    voice: "Ryan",
    length: "0:04",
  },
  {
    id: 1,
    text: "Chapter one. The house at the end of the road.",
    voice: "Emma",
    length: "0:03",
  },
];

export function SpeakPage({
  voice,
  mine,
  installed,
  onVoice,
  onModels,
}: {
  voice: Voice;
  mine: Voice[];
  installed: ModelId[];
  onVoice: (voice: Voice) => void;
  onModels: () => void;
}) {
  const [text, setText] = useState(
    "Good software. No strings attached. Everything you hear is made on your own PC.",
  );
  const [picking, setPicking] = useState(false);
  const [playing, setPlaying] = useState<number>();
  const [results, setResults] = useState(EARLIER);
  const model = modelOf(voice.model);
  const busy = results.some((r) => r.progress !== undefined);
  const remove = (id: number) =>
    setResults((list) => list.filter((r) => r.id !== id));

  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(
      () =>
        setResults((list) =>
          list.map((r) => {
            if (r.progress === undefined) return r;
            const next = r.progress + 0.1;
            return { ...r, progress: next >= 1 ? undefined : next };
          }),
        ),
      250,
    );
    return () => clearInterval(timer);
  }, [busy]);

  return (
    <>
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-[20px] font-semibold">Speak</h1>
        <Button>
          <FileText /> Open text
        </Button>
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
          aria-label="Text to speak"
          rows={6}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Type or paste text"
          className="block w-full resize-y bg-transparent px-4 py-3 text-[14px] leading-relaxed placeholder:text-subtle focus-visible:-outline-offset-2"
        />
        <div className="flex flex-wrap items-end gap-3 border-t border-line px-4 py-3">
          <Options model={voice.model} />
          {installed.includes(voice.model) ? (
            <Button
              variant="primary"
              disabled={!text.trim() || busy}
              onClick={() =>
                setResults([
                  {
                    id: Date.now(),
                    text,
                    voice: voice.name,
                    length: "0:06",
                    progress: 0,
                  },
                  ...results,
                ])
              }
            >
              <Speech /> Speak
            </Button>
          ) : (
            <Button variant="primary" onClick={onModels}>
              <Download /> Get {model.name} ({size(model.gigabytes)})
            </Button>
          )}
        </div>
      </section>

      <section aria-label="Results">
        <h2 className="mb-1 text-[12.5px] text-muted">Today</h2>
        <ul className="divide-y divide-[var(--border)]">
          {results.map((r) =>
            r.progress === undefined ? (
              <li key={r.id} className="flex items-center gap-3 py-2">
                <Button
                  size="icon"
                  aria-label={playing === r.id ? "Pause" : "Play"}
                  onClick={() =>
                    setPlaying(playing === r.id ? undefined : r.id)
                  }
                >
                  {playing === r.id ? <Pause /> : <Play />}
                </Button>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px]">{r.text}</p>
                  <p className="tabular text-[12px] text-subtle">
                    {r.voice} · {r.length}
                  </p>
                </div>
                <div className="flex">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Save sound"
                  >
                    <Download />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Make again"
                  >
                    <RotateCcw />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Delete"
                    onClick={() => remove(r.id)}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </li>
            ) : (
              <li key={r.id} className="flex items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px]">{r.text}</p>
                  <Progress
                    className="mt-2"
                    label="Making the sound"
                    value={r.progress}
                  />
                </div>
                <Button size="sm" onClick={() => remove(r.id)}>
                  Cancel
                </Button>
              </li>
            ),
          )}
        </ul>
      </section>

      <Dialog open={picking} onOpenChange={setPicking}>
        <DialogContent
          title="Choose a voice"
          className="w-[min(560px,calc(100vw-32px))]"
        >
          <div className="flex min-h-0 flex-col gap-3 p-4">
            <VoiceList
              mine={mine}
              action="Choose"
              selected={voice.id}
              onUse={(next) => {
                onVoice(next);
                setPicking(false);
              }}
            />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Only what the model of the chosen voice can really do. */
function Options({ model }: { model: ModelId }) {
  if (model === "kokoro")
    return (
      <div className="flex flex-1 flex-col gap-1.5">
        <Label htmlFor="speed">Speed</Label>
        <Select id="speed" className="w-32" defaultValue="Normal">
          {["0.8×", "0.9×", "Normal", "1.1×", "1.25×", "1.5×"].map((speed) => (
            <option key={speed}>{speed}</option>
          ))}
        </Select>
      </div>
    );
  const directions = model === "custom";
  return (
    <>
      {directions && (
        <div className="flex min-w-52 flex-1 flex-col gap-1.5">
          <Label htmlFor="how">How to say it</Label>
          <Input id="how" placeholder="Optional: calm, excited, whispering" />
        </div>
      )}
      <div className={cn("flex flex-col gap-1.5", !directions && "flex-1")}>
        <Label htmlFor="language">Language</Label>
        <Select id="language" className="w-auto self-start">
          <option>Detect language</option>
          {LANGUAGES.map((language) => (
            <option key={language}>{language}</option>
          ))}
        </Select>
      </div>
    </>
  );
}

function VoiceList({
  mine,
  action,
  selected,
  onUse,
}: {
  mine: Voice[];
  action: string;
  selected?: string;
  onUse: (voice: Voice) => void;
}) {
  const [from, setFrom] = useState<"ready" | "mine">("ready");
  const [query, setQuery] = useState("");
  const found = (from === "ready" ? VOICES : mine).filter((v) =>
    `${v.name} ${v.about}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const groups =
    from === "mine"
      ? [{ title: "", voices: found }]
      : [
          {
            title: "Expressive: follow directions, 10 languages",
            voices: found.filter((v) => v.model === "custom"),
          },
          {
            title: "Small: adjustable speed, English",
            voices: found.filter((v) => v.model === "kokoro"),
          },
        ];

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Segmented
          label="Kind of voice"
          value={from}
          onValueChange={setFrom}
          options={[
            { value: "ready", label: "Ready-made" },
            { value: "mine", label: "Mine" },
          ]}
        />
        <div className="relative min-w-40 flex-1">
          <Search
            className="pointer-events-none absolute top-2 left-2.5 size-4 text-subtle"
            aria-hidden="true"
          />
          <Input
            aria-label="Search voices"
            placeholder="Search, for example “British”"
            className="pl-8"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>
      <div className="min-h-0 overflow-y-auto">
        {groups
          .filter((group) => group.voices.length > 0)
          .map((group) => (
            <section key={group.title} className="mb-4">
              {group.title && (
                <h2 className="mb-1 text-[12.5px] text-muted">{group.title}</h2>
              )}
              <ul className="divide-y divide-[var(--border)]">
                {group.voices.map((v) => (
                  <li key={v.id} className="flex items-center gap-3 py-1.5">
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Listen to ${v.name}`}
                    >
                      <Play />
                    </Button>
                    <div className="min-w-0 flex-1 text-[13px]">
                      <span className="font-medium">{v.name}</span>
                      <span className="block truncate text-[12px] text-muted">
                        {v.about}
                      </span>
                    </div>
                    {v.id === selected ? (
                      <Badge tone="accent">Chosen</Badge>
                    ) : (
                      <Button
                        size="sm"
                        aria-label={`${action} ${v.name}`}
                        onClick={() => onUse(v)}
                      >
                        {action}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        {found.length === 0 && (
          <p className="py-8 text-center text-[13px] text-muted">
            No voice matches.
          </p>
        )}
      </div>
    </>
  );
}

export function VoicesPage({
  mine,
  onUse,
  onNew,
}: {
  mine: Voice[];
  onUse: (voice: Voice) => void;
  onNew: (kind: "clone" | "describe") => void;
}) {
  return (
    <>
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-[20px] font-semibold">Voices</h1>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="primary">
              <Plus /> New voice
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => onNew("clone")}>
              <Mic /> Clone a voice
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onNew("describe")}>
              <WandSparkles /> Describe a voice
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <VoiceList mine={mine} action="Use" onUse={onUse} />
    </>
  );
}

export function ModelsPage({
  installed,
  onChange,
}: {
  installed: ModelId[];
  onChange: (installed: ModelId[]) => void;
}) {
  const used = MODELS.filter((m) => installed.includes(m.id)).reduce(
    (sum, m) => sum + m.gigabytes,
    0,
  );
  return (
    <>
      <header className="flex flex-col gap-1">
        <h1 className="text-[20px] font-semibold">Models</h1>
        <p className="text-[13px] text-muted">
          Each model can do different things. Downloads come from huggingface.co
          and are checked before use. After that, no internet is needed.
        </p>
      </header>
      <ul className="flex flex-col gap-3">
        {MODELS.map((m) => {
          const has = installed.includes(m.id);
          return (
            <li
              key={m.id}
              className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 rounded-lg border border-line bg-surface px-4 py-3 sm:flex-nowrap"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-[14px] font-semibold">{m.name}</h2>
                  {has && <Badge>Installed</Badge>}
                </div>
                <p className="mt-0.5 text-[12.5px] text-muted">{m.use}</p>
                <p className="mt-1 text-[12px] text-subtle">
                  {[...m.can, m.source].join(" · ")}
                </p>
              </div>
              <Button
                size="sm"
                variant={has ? "secondary" : "primary"}
                aria-label={`${has ? "Delete" : `Download ${size(m.gigabytes)},`} ${m.name}`}
                onClick={() =>
                  onChange(
                    has
                      ? installed.filter((id) => id !== m.id)
                      : [...installed, m.id],
                  )
                }
              >
                {has ? <Trash2 /> : <Download />}
                {has ? "Delete" : `Download ${size(m.gigabytes)}`}
              </Button>
            </li>
          );
        })}
      </ul>
      <p className="tabular text-[12.5px] text-muted">
        Models use {size(used)} on this PC.
      </p>
    </>
  );
}

export function SettingsPage({
  theme,
  onTheme,
}: {
  theme: ThemeValue;
  onTheme: (theme: ThemeValue) => void;
}) {
  return (
    <>
      <h1 className="text-[20px] font-semibold">Settings</h1>
      <div className="divide-y divide-[var(--border)]">
        <SettingRow title="Appearance">
          <ThemeSelect value={theme} onChange={onTheme} />
        </SettingRow>
        <SettingRow
          title="Run models on"
          description="Choose the processor if speaking fails or sounds wrong."
          htmlFor="device"
        >
          <Select id="device" className="w-44">
            <option>Automatic</option>
            <option>Processor only</option>
          </Select>
        </SettingRow>
        <SettingRow title="Save sound as" htmlFor="format">
          <Select id="format" className="w-44">
            <option>MP3 (smaller)</option>
            <option>WAV (original)</option>
          </Select>
        </SettingRow>
      </div>
    </>
  );
}
