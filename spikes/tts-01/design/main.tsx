import {
  AudioWaveform,
  Box,
  Settings as Gear,
  Speech,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  cn,
  ToastProvider,
  TooltipProvider,
  useToast,
  type ThemeValue,
} from "../../../packages/ui/components";
import { applyTheme } from "../../../packages/ui/theme";
import { MY_VOICES, VOICES, type ModelId, type Voice } from "./data";
import "./design.css";
import { NewVoice } from "./NewVoice";
import { ModelsPage, SettingsPage, SpeakPage, VoicesPage } from "./pages";

const PAGES = [
  { id: "speak", label: "Speak", icon: Speech },
  { id: "voices", label: "Voices", icon: Users },
  { id: "models", label: "Models", icon: Box },
  { id: "settings", label: "Settings", icon: Gear },
] as const;
type PageId = (typeof PAGES)[number]["id"];

function App() {
  const toast = useToast();
  const [page, setPage] = useState<PageId>("speak");
  const [theme, setTheme] = useState<ThemeValue>("dark");
  const [installed, setInstalled] = useState<ModelId[]>([
    "kokoro",
    "custom",
    "clone",
  ]);
  const [mine, setMine] = useState(MY_VOICES);
  const [voice, setVoice] = useState<Voice>(VOICES[0]);
  const [making, setMaking] = useState<"clone" | "describe">();
  useEffect(() => applyTheme(theme), [theme]);

  const use = (next: Voice) => {
    setVoice(next);
    setPage("speak");
  };

  return (
    <div className="flex h-full flex-col sm:flex-row">
      <aside className="flex shrink-0 flex-col border-b border-line bg-panel sm:w-60 sm:border-r sm:border-b-0">
        <div className="flex items-center gap-2.5 px-4 py-3.5">
          <span className="grid size-7 place-items-center rounded-[7px] bg-[#121621] text-[#a3e635]">
            <AudioWaveform className="size-4.5" aria-hidden="true" />
          </span>
          <div className="min-w-0 leading-tight">
            <span className="block text-[10px] font-semibold tracking-[0.08em] text-subtle">
              UNMETERED LABS
            </span>
            <span className="block text-[14px] font-semibold">Speak</span>
          </div>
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
              onClick={() => setPage(id)}
              className={cn(
                "flex h-9 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors",
                page === id
                  ? "bg-active text-fg"
                  : "text-muted hover:bg-hover hover:text-fg",
              )}
            >
              <Icon className="size-4" aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>
        <p className="mt-auto hidden px-4 py-3 text-[12px] text-subtle sm:block">
          Design preview with sample data. It makes no sound.
        </p>
      </aside>
      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[720px] flex-col gap-6 px-5 py-6 sm:px-8 sm:py-8">
          {page === "speak" && (
            <SpeakPage
              voice={voice}
              mine={mine}
              installed={installed}
              onVoice={setVoice}
              onModels={() => setPage("models")}
            />
          )}
          {page === "voices" && (
            <VoicesPage mine={mine} onUse={use} onNew={setMaking} />
          )}
          {page === "models" && (
            <ModelsPage installed={installed} onChange={setInstalled} />
          )}
          {page === "settings" && (
            <SettingsPage theme={theme} onTheme={setTheme} />
          )}
        </div>
      </main>
      <NewVoice
        kind={making}
        onClose={() => setMaking(undefined)}
        onSave={(next) => {
          setMine([next, ...mine]);
          setMaking(undefined);
          use(next);
          toast({ tone: "success", title: `${next.name} is ready` });
        }}
      />
    </div>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Root element is missing");
createRoot(root).render(
  <ToastProvider>
    <TooltipProvider>
      <App />
    </TooltipProvider>
  </ToastProvider>,
);
