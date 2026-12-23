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
import type { PcHardware } from "@unmetered/ui/model-card";
import { Box, CircleAlert, Maximize, Settings as Gear } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  errorText,
  getAppInfo,
  getHardware,
  getModels,
  getQueue,
  getSettings,
  getStudio,
  listenToDrops,
  type AppInfo,
  type Model,
  type Queue,
  type Settings,
  type Studio,
} from "./api";
import { EnlargePage } from "./pages/EnlargePage";
import { keepFocus } from "./keepFocus";
import { addedText } from "./labels";
import { ModelsPage } from "./pages/ModelsPage";
import type { Choice } from "./pages/OneImage";
import { SettingsPage } from "./pages/SettingsPage";

const POLL_MS = 300;

const PAGES = [
  { id: "enlarge", label: "Enlarge", icon: Maximize },
  { id: "models", label: "Models", icon: Box },
  { id: "settings", label: "Settings", icon: Gear },
] as const;
type PageId = (typeof PAGES)[number]["id"];

const NOTHING: Studio = {
  opening: false,
  image: null,
  work: null,
  result: null,
  failure: null,
};

type Load =
  | { status: "loading" }
  | { status: "error"; message: string }
  | {
      status: "ready";
      settings: Settings;
      info: AppInfo;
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
  const [page, setPage] = useState<PageId>("enlarge");
  const [choice, setChoice] = useState<Choice>({ model: "fast", scale: 4 });
  const [models, setModels] = useState<Model[]>([]);
  const [hardware, setHardware] = useState<PcHardware>();
  const [studio, setStudio] = useState(NOTHING);
  const [queue, setQueue] = useState<Queue>();
  const [over, setOver] = useState(false);
  const main = useRef<HTMLElement>(null);
  const toast = useToast();

  useEffect(() => (main.current ? keepFocus(main.current) : undefined), []);
  useEffect(() => {
    Promise.all([
      getSettings(),
      getAppInfo(),
      getModels(),
      getStudio(),
      getQueue(),
    ]).then(
      ([settings, info, { models }, studio, queue]) => {
        const { model, scale } = settings;
        setChoice({ model, scale });
        setModels(models);
        setStudio(studio);
        setQueue(queue);
        setLoad({ status: "ready", settings, info });
      },
      (e) => setLoad({ status: "error", message: errorText(e) }),
    );
    // Without this only the estimated time may be wrong.
    getHardware().then(setHardware, () => undefined);
  }, []);

  /** The choices are the same for one image and for many. */
  const takeQueue = useCallback((queue: Queue) => {
    setQueue(queue);
    setChoice({ model: queue.model, scale: queue.scale });
  }, []);
  const refresh = useCallback(
    () =>
      Promise.all([getStudio(), getQueue()]).then(
        ([studio, queue]) => {
          setStudio(studio);
          setQueue(queue);
        },
        () => undefined,
      ),
    [],
  );
  const running = studio.work !== null || queue?.running === true;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [running, refresh]);

  useEffect(
    () =>
      listenToDrops(setOver, ({ error, added }) => {
        if (error) toast({ tone: "error", title: error });
        else setPage("enlarge");
        if (added) toast({ title: addedText(added) });
        void refresh();
      }),
    [refresh, toast],
  );

  // Until settings arrive, the native window theme decides the colors.
  const theme = load.status === "ready" ? load.settings.theme : "system";
  useEffect(() => applyTheme(theme), [theme]);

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
          <ProductMark product="upscaler" size={28} />
          <div className="min-w-0 leading-tight">
            <span className="block text-[10px] font-semibold tracking-[0.08em] whitespace-nowrap text-subtle">
              UNMETERED LABS
            </span>
            <span className="block truncate text-[14px] font-semibold">
              Upscaler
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
              {id === "enlarge" && queue && queue.waiting > 0 && (
                <span className="tabular ml-auto rounded-full bg-elevated px-1.5 text-[11px] text-muted">
                  {queue.waiting}
                  <span className="sr-only"> waiting</span>
                </span>
              )}
            </button>
          ))}
        </nav>
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <main
          ref={main}
          tabIndex={-1}
          // Contains the hidden texts for screen readers, which are positioned.
          className="relative min-h-0 flex-1 overflow-y-auto outline-none"
        >
          <div
            className={cn(
              "mx-auto flex min-h-full flex-col px-5 py-6 sm:px-8",
              // The image needs the room.
              page === "enlarge" ? "gap-4" : "max-w-[720px] gap-6 sm:py-8",
            )}
          >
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
            ) : page === "enlarge" && queue ? (
              <EnlargePage
                studio={studio}
                queue={queue}
                choice={choice}
                models={models}
                hardware={hardware}
                gpu={load.settings.gpu}
                over={over}
                onStudio={setStudio}
                onQueue={takeQueue}
                onChoice={setChoice}
                onRefresh={refresh}
                onModels={() => go("models")}
              />
            ) : page === "models" ? (
              <ModelsPage gpu={load.settings.gpu} />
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
