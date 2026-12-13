/** Small presentational building blocks for the panel. */
import { Button, cn } from "@unmetered/ui";
import { Check, ChevronDown, Copy, Crosshair } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { formatColor, toHex, type RGBA } from "../core/color";
import { useController, useInspector } from "./context";

export function Section({
  title,
  action,
  children,
  className,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "border-b border-line px-4 py-3 last:border-b-0",
        className,
      )}
    >
      <div className="mb-2 flex min-h-6 items-center gap-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.07em] text-subtle">
          {title}
        </h3>
        {action && (
          <div className="ml-auto flex items-center gap-1">{action}</div>
        )}
      </div>
      {children}
    </section>
  );
}

/** Label/value row; click the value to copy it. */
export function PropRow({
  label,
  value,
  mono = true,
  copy = true,
}: {
  label: string;
  value: ReactNode;
  mono?: boolean;
  copy?: string | boolean;
}) {
  const controller = useController();
  const text =
    typeof copy === "string" ? copy : typeof value === "string" ? value : "";
  return (
    <div className="group flex min-h-7 items-start gap-3 py-0.5">
      <span className="w-[104px] shrink-0 pt-1 text-[12px] text-muted">
        {label}
      </span>
      {copy && text ? (
        <button
          type="button"
          onClick={() => controller.copy(text, `Copied ${label.toLowerCase()}`)}
          title="Copy"
          className={cn(
            "-mx-1.5 min-w-0 flex-1 rounded px-1.5 py-1 text-left text-[12.5px] break-words text-fg hover:bg-hover",
            mono && "code",
          )}
        >
          {value}
        </button>
      ) : (
        <span
          className={cn(
            "min-w-0 flex-1 py-1 text-[12.5px] break-words text-fg",
            mono && "code",
          )}
        >
          {value}
        </span>
      )}
    </div>
  );
}

export function SwatchChip({
  color,
  size = 18,
  className,
}: {
  color: RGBA;
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "checker inline-block shrink-0 overflow-hidden rounded-[5px] border border-line-strong",
        className,
      )}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <span className="block size-full" style={{ background: toHex(color) }} />
    </span>
  );
}

/** Color row: swatch, label, value in the preferred format; click copies. */
export function ColorRow({
  label,
  color,
  meta,
}: {
  label: string;
  color: RGBA;
  meta?: ReactNode;
}) {
  const controller = useController();
  const format = useInspector((s) => s.settings.colorFormat);
  const value = formatColor(color, format);
  return (
    <button
      type="button"
      onClick={() => controller.copy(value, `Copied ${value}`)}
      className="group -mx-1.5 flex w-[calc(100%+12px)] items-center gap-2.5 rounded-md px-1.5 py-1 text-left hover:bg-hover"
      title="Copy color"
    >
      <SwatchChip color={color} />
      <span className="w-[86px] shrink-0 text-[12px] text-muted">{label}</span>
      <span className="code min-w-0 flex-1 truncate text-[12px] text-fg">
        {value}
      </span>
      {meta}
      <Copy
        className="size-3.5 shrink-0 text-subtle opacity-0 group-hover:opacity-100"
        aria-hidden="true"
      />
    </button>
  );
}

export function CopyButton({
  text,
  label = "Copy",
  toastLabel,
  size = "xs",
}: {
  text: string;
  label?: string;
  toastLabel?: string;
  size?: "xs" | "sm";
}) {
  const controller = useController();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 1400);
    return () => clearTimeout(timer);
  }, [done]);
  return (
    <Button
      size={size}
      variant="ghost"
      onClick={() => {
        void controller.copy(text, toastLabel ?? "Copied");
        setDone(true);
      }}
    >
      {done ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      {label}
    </Button>
  );
}

export function CodeBlock({
  code,
  className,
}: {
  code: string;
  className?: string;
}) {
  return (
    <pre
      className={cn(
        "code max-h-[320px] overflow-auto overscroll-contain rounded-lg border border-line bg-surface p-3 whitespace-pre-wrap break-words text-fg",
        className,
      )}
    >
      {code}
    </pre>
  );
}

export function IconButton({
  label,
  className,
  children,
  ...props
}: ComponentProps<"button"> & { label: string }) {
  return (
    <Button
      size="icon-sm"
      variant="ghost"
      aria-label={label}
      title={label}
      className={className}
      {...props}
    >
      {children}
    </Button>
  );
}

export function LocateButton({
  ids,
  title,
  label,
}: {
  ids: number[];
  title: string;
  label?: string;
}) {
  const controller = useController();
  if (ids.length === 0) return null;
  return label ? (
    <Button
      size="xs"
      variant="ghost"
      onClick={() => controller.locate(ids, title)}
    >
      <Crosshair aria-hidden="true" />
      {label}
    </Button>
  ) : (
    <IconButton
      label={`Locate on page (${ids.length})`}
      onClick={() => controller.locate(ids, title)}
    >
      <Crosshair aria-hidden="true" />
    </IconButton>
  );
}

/** Filter chip with optional count. */
export function Chip({
  active,
  onClick,
  children,
  count,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  count?: number;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11.5px] font-medium transition-colors",
        active
          ? "border-transparent bg-[var(--accent)] text-[var(--on-accent)]"
          : "border-line-strong text-muted hover:bg-hover hover:text-fg",
      )}
    >
      {children}
      {count !== undefined && (
        <span className={cn("tabular", active ? "opacity-70" : "text-subtle")}>
          {count}
        </span>
      )}
    </button>
  );
}

/**
 * Lightweight dropdown rendered inside the shadow root (Radix menus portal to
 * document.body, outside our styles). Escape and outside clicks close it.
 */
export function Menu({
  label,
  icon,
  items,
  align = "end",
  variant = "secondary",
}: {
  label: string;
  icon?: ReactNode;
  items: { label: string; hint?: string; onSelect: () => void }[];
  align?: "start" | "end";
  variant?: "secondary" | "primary" | "ghost";
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const root = ref.current?.getRootNode() as
      | ShadowRoot
      | Document
      | undefined;
    const onDown = (event: Event) => {
      if (!ref.current?.contains(event.composedPath()[0] as Node))
        setOpen(false);
    };
    root?.addEventListener("pointerdown", onDown);
    return () => root?.removeEventListener("pointerdown", onDown);
  }, [open]);
  return (
    <div
      ref={ref}
      className="relative"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          setOpen(false);
          ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
        }
        if (open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
          event.preventDefault();
          const buttons = [
            ...(listRef.current?.querySelectorAll<HTMLButtonElement>(
              "button",
            ) ?? []),
          ];
          const index = buttons.indexOf(event.target as HTMLButtonElement);
          const next =
            event.key === "ArrowDown"
              ? (index + 1) % buttons.length
              : (index - 1 + buttons.length) % buttons.length;
          buttons[next]?.focus();
        }
      }}
    >
      <Button
        size="xs"
        variant={variant}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {icon}
        {label}
        <ChevronDown aria-hidden="true" />
      </Button>
      {open && (
        <div
          ref={listRef}
          role="menu"
          className={cn(
            "animate-pop absolute top-[calc(100%+4px)] z-30 min-w-[200px] rounded-lg border border-line-strong bg-surface p-1 shadow-pop",
            align === "end" ? "right-0" : "left-0",
          )}
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
              className="flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-[12.5px] text-fg hover:bg-hover focus-visible:bg-hover focus-visible:outline-none"
            >
              <span className="flex-1">{item.label}</span>
              {item.hint && (
                <span className="text-[11px] text-subtle">{item.hint}</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Empty({
  icon,
  title,
  children,
  action,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      role="status"
      className="flex flex-col items-center gap-2 px-6 py-10 text-center"
    >
      <div
        className="mb-1 grid size-10 place-items-center rounded-lg border border-line bg-surface text-muted [&_svg]:size-5"
        aria-hidden="true"
      >
        {icon}
      </div>
      <p className="text-[13.5px] font-semibold text-fg">{title}</p>
      {children && (
        <div className="max-w-[300px] text-[12.5px] text-muted">{children}</div>
      )}
      {action && <div className="mt-2 flex gap-2">{action}</div>}
    </div>
  );
}
