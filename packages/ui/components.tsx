import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ComponentProps,
  type ReactNode,
} from "react";

export function Button({
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button className={`button ${className}`} {...props} />;
}
export function Input(props: ComponentProps<"input">) {
  return <input className="control" {...props} />;
}
export function Select(props: ComponentProps<"select">) {
  return <select className="control" {...props} />;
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
