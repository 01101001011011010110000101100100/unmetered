import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { ComponentProps, ReactNode } from "react";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// Adapted from the shadcn/ui Button pattern (MIT); styled with shared tokens.
export const buttonVariants = cva(
  "inline-flex shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-md border font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "border-transparent bg-[var(--accent)] text-[var(--on-accent)] shadow-xs hover:bg-[var(--accent-hover)]",
        secondary:
          "border-line-strong bg-surface text-fg shadow-xs hover:bg-hover",
        ghost: "border-transparent bg-transparent text-fg hover:bg-hover",
        subtle: "border-transparent bg-elevated text-fg hover:bg-active",
        danger:
          "border-transparent bg-danger-soft text-danger hover:bg-[color-mix(in_srgb,var(--danger)_18%,transparent)]",
      },
      size: {
        xs: "h-6 px-2 text-xs [&_svg]:size-3.5",
        sm: "h-7 px-2.5 text-[12.5px] [&_svg]:size-3.5",
        md: "h-8 px-3 text-[13px] [&_svg]:size-4",
        icon: "size-8 [&_svg]:size-4",
        "icon-sm": "size-7 [&_svg]:size-3.5",
        "icon-xs": "size-6 [&_svg]:size-3.5",
      },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

export function Button({
  className,
  variant,
  size,
  asChild = false,
  type = "button",
  ...props
}: ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Component = asChild ? Slot : "button";
  return (
    <Component
      type={asChild ? undefined : type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

const controlClasses =
  "h-8 w-full min-w-0 rounded-md border border-control bg-surface px-2.5 text-[13px] text-fg placeholder:text-subtle transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[var(--ring)] disabled:opacity-50";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(controlClasses, className)} {...props} />;
}

export function Select({ className, ...props }: ComponentProps<"select">) {
  return (
    <select className={cn(controlClasses, "pr-7", className)} {...props} />
  );
}

export function Label({ className, ...props }: ComponentProps<"label">) {
  return (
    <label
      className={cn("text-[12.5px] font-medium text-fg", className)}
      {...props}
    />
  );
}

export function Kbd({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <kbd
      className={cn(
        "inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-line-strong bg-surface px-1 font-sans text-[10.5px] font-medium text-muted",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

const badgeVariants = cva(
  "inline-flex shrink-0 items-center gap-1 rounded px-1.5 text-[11px] font-medium leading-[18px]",
  {
    variants: {
      tone: {
        neutral: "bg-elevated text-muted",
        accent: "bg-accent-soft text-accent-fg",
        warning: "bg-warning-soft text-warning",
        danger: "bg-danger-soft text-danger",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

export function Badge({
  children,
  tone,
  className,
  title,
}: { children: ReactNode; className?: string; title?: string } & VariantProps<
  typeof badgeVariants
>) {
  return (
    <span className={cn(badgeVariants({ tone }), className)} title={title}>
      {children}
    </span>
  );
}

export function Separator({
  orientation = "horizontal",
  className,
}: {
  orientation?: "horizontal" | "vertical";
  className?: string;
}) {
  return (
    <div
      role="separator"
      aria-orientation={orientation}
      className={cn(
        "shrink-0 bg-line",
        orientation === "horizontal" ? "h-px w-full" : "mx-1 h-5 w-px",
        className,
      )}
    />
  );
}

export function Spinner({
  className,
  label = "Loading",
}: {
  className?: string;
  label?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      role="img"
      aria-label={label}
      className={cn(
        "size-4 animate-spin text-muted motion-reduce:animate-none",
        className,
      )}
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.25"
        strokeWidth="2.5"
      />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Determinate when `value` is a number between 0 and 1, otherwise indeterminate. */
export function Progress({
  value,
  label,
  className,
}: {
  value?: number;
  label: string;
  className?: string;
}) {
  const determinate = typeof value === "number" && Number.isFinite(value);
  const percent = determinate
    ? Math.round(Math.min(1, Math.max(0, value)) * 100)
    : undefined;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={cn(
        "relative h-1 w-full overflow-hidden rounded-full bg-elevated",
        className,
      )}
    >
      <div
        className={cn(
          "absolute inset-y-0 left-0 rounded-full bg-[var(--accent)] transition-[width] duration-200",
          !determinate && "w-2/5 animate-indeterminate",
        )}
        style={determinate ? { width: `${percent}%` } : undefined}
      />
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  children,
  action,
  tone = "neutral",
  className,
}: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  tone?: "neutral" | "error";
  className?: string;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex flex-col items-center justify-center gap-2 px-6 py-8 text-center",
        className,
      )}
    >
      {icon && (
        <div
          className={cn(
            "mb-1 grid size-10 place-items-center rounded-lg border border-line bg-surface [&_svg]:size-5",
            tone === "error" ? "text-danger" : "text-muted",
          )}
          aria-hidden="true"
        >
          {icon}
        </div>
      )}
      <p className="text-[13.5px] font-semibold text-fg">{title}</p>
      {children && (
        <div className="max-w-[340px] text-[12.5px] text-muted">{children}</div>
      )}
      {action && <div className="mt-2 flex gap-2">{action}</div>}
    </div>
  );
}

/** Backwards-compatible status block. */
export function State({
  kind,
  title,
  children,
}: {
  kind: "empty" | "loading" | "error";
  title: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`state state-${kind}`}
      role={kind === "error" ? "alert" : "status"}
    >
      <strong>{title}</strong>
      <p>{children}</p>
    </div>
  );
}

/** Unmetered Labs mark: lime U on a dark tile, with a table glyph. */
export function Logo({
  className,
  size = 24,
}: {
  className?: string;
  size?: number;
}) {
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      aria-hidden="true"
      className={cn("shrink-0", className)}
    >
      <rect width="32" height="32" rx="8" fill="#101217" />
      <rect
        x="0.5"
        y="0.5"
        width="31"
        height="31"
        rx="7.5"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.08"
      />
      <path
        d="M8 7v9.5c0 5.2 3 8.5 8 8.5s8-3.3 8-8.5V7h-4.2v9.6c0 2.9-1.2 4.4-3.8 4.4s-3.8-1.5-3.8-4.4V7H8Z"
        fill="#A3E635"
      />
      <path
        d="M13.6 11.2h4.8M13.6 14.4h4.8"
        stroke="#A3E635"
        strokeOpacity="0.55"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}
