import {
  cn,
  EmptyState,
  ProductMark,
  Spinner,
  SupportButton,
  ToastProvider,
  TooltipProvider,
} from "@unmetered/ui";
import { applyTheme } from "@unmetered/ui/theme";
import { AudioLines, Box, CircleAlert, Settings as Gear } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  errorText,
  getAppInfo,
  getSettings,
  type AppInfo,
  type Settings,
} from "./api";
import { Home } from "./pages/Home";
import { ModelsPage } from "./pages/ModelsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { RecordingBar, useRecording } from "./recording";

const PAGES = [
  { id: "home", label: "Transcribe", icon: AudioLines },
  { id: "models", label: "Models", icon: Box },
  { id: "settings", label: "Settings", icon: Gear },
] as const;
type PageId = (typeof PAGES)[number]["id"];

type Load =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; settings: Settings; info: AppInfo };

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
  const [page, setPage] = useState<PageId>("home");
  const main = useRef<HTMLElement>(null);
  const recording = useRecording();

  useEffect(() => {
    Promise.all([getSettings(), getAppInfo()]).then(
      ([settings, info]) => setLoad({ status: "ready", settings, info }),
      (e) => setLoad({ status: "error", message: errorText(e) }),
    );
  }, []);

  // Until settings arrive, the native window theme decides the colors.
  const theme = load.status === "ready" ? load.settings.theme : "system";
  useEffect(() => applyTheme(theme), [theme]);

  const go = (id: PageId) => {
    setPage(id);
    main.current?.focus({ preventScroll: true });
    main.current?.scrollTo({ top: 0 });
  };

  return (
    <div className="flex h-full flex-col sm:flex-row">
      <aside className="flex shrink-0 flex-col border-b border-line bg-panel sm:w-60 sm:border-r sm:border-b-0">
        <div className="flex items-center gap-2.5 px-4 py-3.5">
          <ProductMark product="transcribe" size={28} />
          <div className="min-w-0 leading-tight">
            <span className="block text-[10px] font-semibold tracking-[0.08em] whitespace-nowrap text-subtle">
              UNMETERED LABS
            </span>
            <span className="block truncate text-[14px] font-semibold">
              Transcribe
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
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <RecordingBar control={recording} onStopped={() => go("home")} />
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
            ) : page === "home" ? (
              <Home
                recording={recording}
                settings={load.settings}
                onChange={(settings) => setLoad({ ...load, settings })}
                onOpenModels={() => go("models")}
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
