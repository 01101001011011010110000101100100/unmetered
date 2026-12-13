import { cn, Input, useToast } from "@unmetered/ui";
import {
  BarChart3,
  CalendarClock,
  Gauge,
  ListChecks,
  Settings,
  Timer,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import type { Request } from "../../core/messages";
import { send } from "../state";

/** Sends a request and shows its error as a toast. Resolves to success. */
export function useSend() {
  const toast = useToast();
  return async (request: Request, success?: string): Promise<boolean> => {
    const result = await send(request);
    if (!result.ok) {
      toast({ title: result.error, tone: "error" });
      return false;
    }
    if (success) toast({ title: success, tone: "success" });
    return true;
  };
}

/** Integer input that commits a clamped value on blur or Enter. */
export function NumberField({
  value,
  min,
  max,
  onCommit,
  disabled,
  label,
  suffix,
  id,
}: {
  value: number;
  min: number;
  max: number;
  onCommit: (value: number) => void;
  disabled?: boolean;
  label: string;
  suffix?: string;
  id?: string;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Number(text);
    if (!Number.isFinite(n) || text.trim() === "")
      return setText(String(value));
    const clamped = Math.min(max, Math.max(min, Math.round(n)));
    setText(String(clamped));
    if (clamped !== value) onCommit(clamped);
  };
  return (
    <span className="inline-flex items-center gap-1.5">
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={text}
        disabled={disabled}
        aria-label={label}
        className="w-[72px] text-right tabular"
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
        }}
      />
      {suffix && <span className="text-[12px] text-muted">{suffix}</span>}
    </span>
  );
}

const SECTION_ICONS: Record<string, LucideIcon> = {
  Lists: ListChecks,
  Schedules: CalendarClock,
  "Focus timer": Timer,
  Friction: Gauge,
  Stats: BarChart3,
  Settings: Settings,
};

export function Section({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  const Icon = SECTION_ICONS[title];
  return (
    <section aria-labelledby={id} className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-5">
        <div className="flex min-w-0 items-start gap-3.5">
          {Icon && (
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-fg">
              <Icon className="size-5" aria-hidden="true" />
            </span>
          )}
          <div className="min-w-0">
            <h2
              id={id}
              className="text-[20px] leading-tight font-semibold tracking-tight"
            >
              {title}
            </h2>
            {description && (
              <p className="mt-1 max-w-[620px] text-[13px] text-muted">
                {description}
              </p>
            )}
          </div>
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        )}
      </div>
      {children}
    </section>
  );
}

export function Panel({
  children,
  className,
  title,
}: {
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <div className={cn("rounded-xl border border-line bg-surface", className)}>
      {title && (
        <h3 className="border-b border-line px-4 py-2.5 text-[11px] font-semibold tracking-wide text-subtle uppercase">
          {title}
        </h3>
      )}
      <div className="divide-y divide-[var(--border)] px-4">{children}</div>
    </div>
  );
}
