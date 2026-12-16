/** The small bar shown while dictating. It never takes the keyboard focus. It
 * shows the latest words during a dictation, and the first ones when the text was
 * only copied. Always dark, as it floats over other programs. */
import { recordSuccessfulUse } from "@unmetered/ui/support-state";
import { Check, CircleAlert, ClipboardCheck, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { closeOverlay, onDictation, type DictationView } from "./api";
import "./app.css";
import { clock } from "./labels";
import "./overlay.css";

const BARS = 5;

function Overlay() {
  const [view, setView] = useState<DictationView>();
  const [levels, setLevels] = useState<number[]>([]);

  useEffect(() => {
    const stop = onDictation((next) => {
      setView(next);
      setLevels((old) =>
        next.phase === "listening" ? [...old, next.level].slice(-BARS) : [],
      );
      if (next.phase === "inserted") void recordSuccessfulUse();
    });
    return () => void stop.then((unlisten) => unlisten());
  }, []);

  if (!view || view.phase === "hidden") return null;
  const { icon, title, detail } = describe(view, levels);
  const words =
    view.phase === "listening" || view.phase === "writing" ? view.words : "";
  return (
    <div className="bar">
      <span className="icon" data-phase={view.phase} aria-hidden="true">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="tabular title">{title}</p>
        {words ? (
          <div className="words">
            <p>{words}</p>
          </div>
        ) : (
          <p className="detail">{detail}</p>
        )}
      </div>
      {!(view.phase === "inserted" && view.sure) && (
        <button
          type="button"
          aria-label={
            view.phase === "listening" || view.phase === "writing"
              ? "Cancel dictation"
              : "Close"
          }
          onClick={() => void closeOverlay()}
        >
          <X aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

function describe(
  view: Exclude<DictationView, { phase: "hidden" }>,
  levels: number[],
): { icon: ReactNode; title: string; detail: string } {
  const cancels = view.escape ? "Esc cancels" : undefined;
  switch (view.phase) {
    case "listening":
      return {
        icon: Array.from({ length: BARS }, (_, i) => (
          <i
            key={i}
            style={{ height: `${4 + 18 * Math.min(1, levels[i] ?? 0)}px` }}
          />
        )),
        title: `Listening ${clock(view.elapsedMs)}`,
        detail: view.silent
          ? "No sound yet. Is the microphone muted?"
          : [view.program && `To: ${view.program}`, cancels]
              .filter(Boolean)
              .join(" · "),
      };
    case "writing":
      return {
        icon: [0, 1, 2].map((i) => <b key={i} />),
        title: "Turning speech into text",
        detail: ["On this PC", cancels].filter(Boolean).join(" · "),
      };
    case "inserted":
      return {
        icon: <Check />,
        // Some languages do not put spaces between words.
        title:
          (view.sure ? "Inserted" : "Pasted") +
          (view.words > 1 ? ` ${view.words} words` : ""),
        detail: view.sure
          ? (view.program ?? "")
          : "Not there? Right-click the tray icon to copy it",
      };
    case "copied":
      return {
        icon: <ClipboardCheck />,
        title: "Copied. Press Ctrl+V to paste it",
        detail: view.start,
      };
    case "problem":
      return {
        icon: <CircleAlert />,
        title: "Nothing was inserted",
        detail: view.message,
      };
  }
}

const root = document.getElementById("root");
if (!root) throw new Error("Root element is missing");
createRoot(root).render(<Overlay />);
