import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";

// Adapted from the shadcn/ui Button pattern (MIT); utilities use shared tokens.
const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md border text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-text)] disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default:
          "border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--elevated)]",
        primary:
          "border-[var(--accent-text)] bg-[var(--accent)] text-[var(--on-accent)] hover:bg-lime-300",
      },
      size: {
        default: "h-8 px-3",
        icon: "size-8",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);
function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
export function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Component = asChild ? Slot : "button";
  return (
    <Component
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
const controlClasses =
  "h-8 max-w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-xs text-[var(--text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-text)] disabled:opacity-50";
export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(controlClasses, className)} {...props} />;
}
export function Select({ className, ...props }: ComponentProps<"select">) {
  return <select className={cn(controlClasses, className)} {...props} />;
}
export function Card({ children }: { children: ReactNode }) {
  return <section className="card">{children}</section>;
}
export function Badge({ children }: { children: ReactNode }) {
  return <span className="badge">{children}</span>;
}
export function Tooltip({
  text,
  children,
}: {
  text: string;
  children: (props: {
    "aria-describedby": string;
    onFocus: () => void;
    onBlur: () => void;
    onKeyDown: (event: React.KeyboardEvent) => void;
  }) => ReactNode;
}) {
  const id = useId();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const visible = (hovered || focused) && !dismissed;
  useEffect(() => {
    if (!visible) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDismissed(true);
    };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [visible]);
  return (
    <span
      className="tooltip"
      onMouseEnter={() => {
        setHovered(true);
        setDismissed(false);
      }}
      onMouseLeave={() => setHovered(false)}
    >
      {children({
        "aria-describedby": id,
        onFocus: () => {
          setFocused(true);
          setDismissed(false);
        },
        onBlur: () => setFocused(false),
        onKeyDown: (event) => {
          if (event.key === "Escape") setDismissed(true);
        },
      })}
      <span
        id={id}
        role="tooltip"
        className="tooltip-content"
        hidden={!visible}
      >
        {text}
      </span>
    </span>
  );
}
export function Dialog({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog ref={ref} aria-labelledby={titleId} onClose={onClose}>
      <h2 id={titleId}>{title}</h2>
      {children}
      <Button onClick={() => ref.current?.close()}>Close</Button>
    </dialog>
  );
}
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
export function ProductHeader({ name }: { name: string }) {
  return (
    <header className="header">
      <span className="brand" aria-hidden="true">
        <svg viewBox="0 0 32 32" fill="none">
          <path
            d="M7 6v11c0 6 3 9 9 9s9-3 9-9V6h-5v11c0 3-1 4-4 4s-4-1-4-4V6H7Z"
            fill="currentColor"
          />
          <path d="M13 9h6M13 13h6" stroke="#101217" strokeWidth="1.5" />
        </svg>
      </span>
      <div>
        <span className="eyebrow">UNMETERED LABS</span>
        <h1>{name}</h1>
      </div>
    </header>
  );
}
export function ProductFooter({
  links = [],
}: {
  links?: { label: string; href: string }[];
}) {
  return (
    <footer className="footer">
      <span>Designed for local processing</span>
      <span>Good software. No strings attached.</span>
      {links.length > 0 && (
        <nav aria-label="Resources">
          {links.map((link) => (
            <a
              key={link.href}
              href={link.href}
              target="_blank"
              rel="noopener noreferrer"
            >
              {link.label}
            </a>
          ))}
        </nav>
      )}
    </footer>
  );
}

export function SettingsSection({ children }: { children: ReactNode }) {
  const id = useId();
  return (
    <section className="settings" aria-labelledby={id}>
      <h2 id={id}>Settings</h2>
      {children}
    </section>
  );
}
export function ThemeSelect({
  value,
  onChange,
}: {
  value: "system" | "light" | "dark";
  onChange: (value: "system" | "light" | "dark") => void;
}) {
  const id = useId();
  return (
    <div className="setting-row">
      <div>
        <label htmlFor={id}>Appearance</label>
        <p>Choose your preferred theme.</p>
      </div>
      <Select
        id={id}
        value={value}
        onChange={(event) =>
          onChange(event.target.value as "system" | "light" | "dark")
        }
      >
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </Select>
    </div>
  );
}
