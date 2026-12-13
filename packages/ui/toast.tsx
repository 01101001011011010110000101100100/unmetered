import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { cn } from "./primitives";

export type ToastTone = "success" | "error" | "info";

export interface ToastOptions {
  title: string;
  description?: string;
  tone?: ToastTone;
  action?: { label: string; onClick: () => void };
}

interface ToastItem extends ToastOptions {
  id: number;
}

const ToastContext = createContext<(toast: ToastOptions) => void>(
  () => undefined,
);

export function useToast() {
  return useContext(ToastContext);
}

/** Non-blocking notifications announced through a polite live region. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(0);
  const dismiss = useCallback((id: number) => {
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);
  const show = useCallback(
    (toast: ToastOptions) => {
      const id = ++next.current;
      setItems((current) => [...current.slice(-2), { ...toast, id }]);
      setTimeout(() => dismiss(id), toast.tone === "error" ? 8000 : 4000);
    },
    [dismiss],
  );
  const value = useMemo(() => show, [show]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        role="status"
        className="pointer-events-none fixed bottom-3 left-1/2 z-[60] flex w-[min(420px,calc(100vw-24px))] -translate-x-1/2 flex-col gap-2"
      >
        {items.map((item) => {
          const Icon =
            item.tone === "error"
              ? CircleAlert
              : item.tone === "success"
                ? CircleCheck
                : Info;
          return (
            <div
              key={item.id}
              className="animate-pop pointer-events-auto flex items-start gap-2.5 rounded-lg border border-line-strong bg-surface px-3 py-2.5 text-[13px] text-fg shadow-pop"
            >
              <Icon
                aria-hidden="true"
                className={cn(
                  "mt-px size-4 shrink-0",
                  item.tone === "error"
                    ? "text-danger"
                    : item.tone === "success"
                      ? "text-accent-fg"
                      : "text-muted",
                )}
              />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{item.title}</p>
                {item.description && (
                  <p className="mt-0.5 text-[12px] text-muted">
                    {item.description}
                  </p>
                )}
              </div>
              {item.action && (
                <button
                  type="button"
                  className="shrink-0 rounded px-1.5 py-0.5 text-[12.5px] font-medium text-accent-fg hover:bg-hover focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
                  onClick={() => {
                    item.action?.onClick();
                    dismiss(item.id);
                  }}
                >
                  {item.action.label}
                </button>
              )}
              <button
                type="button"
                aria-label="Dismiss notification"
                className="-mr-1 grid size-5 shrink-0 place-items-center rounded text-muted hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
                onClick={() => dismiss(item.id)}
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}
