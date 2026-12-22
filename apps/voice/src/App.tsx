import {
  cn,
  EmptyState,
  ProductMark,
  Spinner,
  SupportButton,
  ToastProvider,
  TooltipProvider,
  useToast,
} from "@unmetered/ui";
import { applyTheme } from "@unmetered/ui/theme";
import {
  AudioLines,
  Box,
  CircleAlert,
  Settings as Gear,
  Speech as SpeechIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  errorText,
  getAppInfo,
  getModels,
  getSettings,
  getSpeeches,
  getVoices,
  type AppInfo,
  type Model,
  type Settings,
  type Speech,
  type Voice,
} from "./api";
import { LoadedModel } from "./LoadedModel";
import { ModelsPage } from "./pages/ModelsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SpeakPage, type Draft } from "./pages/SpeakPage";
import { VoicesPage } from "./pages/VoicesPage";
import { useSound } from "./sound";

const POLL_MS = 300;

const PAGES = [
  { id: "speak", label: "Speak", icon: SpeechIcon },
  { id: "voices", label: "Voices", icon: AudioLines },
  { id: "models", label: "Models", icon: Box },
  { id: "settings", label: "Settings", icon: Gear },
] as const;
type PageId = (typeof PAGES)[number]["id"];

const EMPTY: Draft = {
  text: "",
  voice: "",
  model: "small",
  speed: 1,
  directions: "",
  language: null,
  emotion: 0.5,
};

type Load =
  | { status: "loading" }
  | { status: "error"; message: string }
  | {
      status: "ready";
      settings: Settings;
      info: AppInfo;
      voices: Voice[];
    };

export function App() {
  return (
    <ToastProvider>
      <TooltipProvider>
        <Shell />
      </TooltipProvider>
    </ToastProvider>
  );
}

function Shell() {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [page, setPage] = useState<PageId>("speak");
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [models, setModels] = useState<Model[]>([]);
  const [speeches, setSpeeches] = useState<Speech[]>([]);
  const main = useRef<HTMLElement>(null);
  const toast = useToast();
  const player = useSound(() =>
    toast({ tone: "error", title: "The sound could not be played." }),
  );

  useEffect(() => {
    Promise.all([
      getSettings(),
      getAppInfo(),
      getVoices(),
      getModels(),
      getSpeeches(),
    ]).then(
      ([settings, info, voices, { models }, speeches]) => {
        const { voice, speed, model, language } = settings;
        setDraft({ ...EMPTY, voice, speed, model, language });
        setModels(models);
        setSpeeches(speeches);
        setLoad({ status: "ready", settings, info, voices });
      },
      (e) => setLoad({ status: "error", message: errorText(e) }),
    );
  }, []);

  const running = speeches.find((s) => s.status === "running")?.id;
  const { play } = player;
  const silent = useRef(true);
  useEffect(() => {
    silent.current = !player.sound.playing;
  });
  const refresh = useCallback(
    () => getSpeeches().then(setSpeeches, () => undefined),
    [],
  );
  useEffect(() => {
    if (running === undefined) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [running, refresh]);

  // Plays what was just made, unless something else is playing.
  const previous = useRef(running);
  useEffect(() => {
    const ended = previous.current;
    previous.current = running;
    if (ended === undefined || ended === running) return;
    const done = speeches.some((s) => s.id === ended && s.status === "done");
    if (done && silent.current) play(String(ended));
  }, [running, speeches, play]);

  // Until settings arrive, the native window theme decides the colors.
  const theme = load.status === "ready" ? load.settings.theme : "system";
  useEffect(() => applyTheme(theme), [theme]);

  const setVoices = (voices: Voice[]) =>
    setLoad((load) => (load.status === "ready" ? { ...load, voices } : load));

  const go = (id: PageId) => {
    setPage(id);
    // Models can be downloaded or deleted on their page.
    void getModels().then(
      ({ models }) => setModels(models),
      () => undefined,
    );
    main.current?.focus({ preventScroll: true });
    main.current?.scrollTo({ top: 0 });
  };

  return (
    <div className="flex h-full flex-col sm:flex-row">
      <aside className="flex shrink-0 flex-col border-b border-line bg-panel sm:w-60 sm:border-r sm:border-b-0">
        <div className="flex items-center gap-2.5 px-4 py-3.5">
          <ProductMark product="voice" size={28} />
          <div className="min-w-0 leading-tight">
            <span className="block text-[10px] font-semibold tracking-[0.08em] whitespace-nowrap text-subtle">
              UNMETERED LABS
            </span>
            <span className="block truncate text-[14px] font-semibold">
              Voice
            </span>
          </div>
          <SupportButton className="-mr-1 ml-auto" />
        </div>
        <nav
          aria-label="Main"
          className="flex flex-wrap gap-1 px-2 pb-2 sm:flex-col"
        >
          {PAGES.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              aria-current={page === id ? "page" : undefined}
              onClick={() => go(id)}
              className={cn(
                "flex h-9 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors focus-visible:outline-offset-0",
                page === id
                  ? // High contrast themes remove the background.
                    "bg-active text-fg forced-colors:outline-2 forced-colors:-outline-offset-2"
                  : "text-muted hover:bg-hover hover:text-fg",
              )}
            >
              <Icon className="size-4" aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>
        <LoadedModel className="sm:mt-auto" />
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <main
          ref={main}
          tabIndex={-1}
          // Contains the hidden texts for screen readers, which are positioned.
          className="relative min-h-0 flex-1 overflow-y-auto outline-none"
        >
          <div className="mx-auto flex min-h-full max-w-[720px] flex-col gap-6 px-5 py-6 sm:px-8 sm:py-8">
            {load.status === "loading" ? (
              <div className="grid flex-1 place-items-center">
                <Spinner label="Starting" />
              </div>
            ) : load.status === "error" ? (
              <EmptyState
                icon={<CircleAlert />}
                tone="error"
                title="The app could not start properly"
              >
                {load.message} Close the app and open it again.
              </EmptyState>
            ) : page === "speak" ? (
              <SpeakPage
                draft={draft}
                voices={load.voices}
                models={models}
                speeches={speeches}
                player={player}
                onDraft={setDraft}
                onSpeeches={setSpeeches}
                onModels={() => go("models")}
              />
            ) : page === "voices" ? (
              <VoicesPage
                voices={load.voices}
                models={models}
                player={player}
                selected={draft.voice}
                onVoices={setVoices}
                onUse={({ id }) => {
                  setDraft({ ...draft, voice: id });
                  go("speak");
                }}
                onModels={() => go("models")}
              />
            ) : page === "models" ? (
              <ModelsPage />
            ) : (
              <SettingsPage
                settings={load.settings}
                info={load.info}
                onChange={(settings) => setLoad({ ...load, settings })}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
