import { Button, cn, Tip } from "@unmetered/ui";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { getLoaded, unloadModel, type Loaded } from "./api";
import { MODELS } from "./labels";

const POLL_MS = 1000;

const PHASES = {
  loading: "Loading…",
  working: "Speaking…",
  ready: "Ready to speak",
};

/** Shows which model is in memory, and lets the user free it. */
export function LoadedModel({ className }: { className?: string }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    const refresh = () => {
      // Nobody sees it while the window is minimized.
      if (!document.hidden) getLoaded().then(setLoaded, () => undefined);
    };
    refresh();
    const timer = setInterval(refresh, POLL_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  if (!loaded) return null;
  const { model, gpu, phase } = loaded;
  const where = gpu ? "graphics card" : "PC";
  return (
    <section
      aria-label="Model in memory"
      className={cn(
        "flex min-h-12 items-center gap-2.5 border-t border-line pr-3 pl-[18px]",
        className,
      )}
    >
      {/* As wide as the icons above it. */}
      <span
        aria-hidden="true"
        className="grid size-4 shrink-0 place-items-center"
      >
        <span
          className={cn(
            "size-1.5 rounded-full",
            phase === "ready"
              ? "bg-[var(--accent)]"
              : "bg-[var(--subtle)] motion-safe:animate-pulse",
          )}
        />
      </span>
      <div className="min-w-0 flex-1 py-2 leading-tight">
        <p className="truncate text-[13px] font-medium">{MODELS[model].name}</p>
        <p className="mt-0.5 truncate text-[12px] text-subtle">
          {PHASES[phase]}
        </p>
      </div>
      {phase === "ready" && (
        <Tip
          side="right"
          label={`Free the memory of the ${where}. The model stays loaded for 5 minutes, so that the next speech starts faster.`}
        >
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Free the memory"
            onClick={() => void unloadModel().then(setLoaded, () => undefined)}
          >
            <X aria-hidden="true" />
          </Button>
        </Tip>
      )}
    </section>
  );
}
