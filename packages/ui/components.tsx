import { useId, type ReactNode } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { Logo } from "./marks";
import { Segmented } from "./controls";

export * from "./primitives";
export * from "./overlays";
export * from "./controls";
export * from "./toast";
export * from "./resize";
export * from "./marks";
export * from "./support";

export function ProductHeader({
  name,
  children,
}: {
  name: string;
  children?: ReactNode;
}) {
  return (
    <header className="header flex items-center gap-2.5">
      <Logo size={26} />
      <div className="min-w-0 leading-tight">
        <span className="eyebrow block text-[10px] font-semibold tracking-[0.08em] text-subtle">
          UNMETERED LABS
        </span>
        <h1 className="text-[13.5px] font-semibold text-fg">{name}</h1>
      </div>
      {children}
    </header>
  );
}

export function ProductFooter({
  links = [],
}: {
  links?: { label: string; href: string }[];
}) {
  return (
    <footer className="footer flex items-center gap-3 text-[11.5px] text-subtle">
      <span>Processed locally on this device</span>
      {links.length > 0 && (
        <nav aria-label="Resources" className="ml-auto flex gap-3">
          {links.map((link) => (
            <a
              key={link.href}
              href={link.href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent-fg hover:underline"
            >
              {link.label}
            </a>
          ))}
        </nav>
      )}
    </footer>
  );
}

export function SettingsSection({
  title = "Settings",
  children,
}: {
  title?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="settings" aria-labelledby={id}>
      <h2
        id={id}
        className="text-[11px] font-semibold uppercase tracking-wide text-subtle"
      >
        {title}
      </h2>
      <div className="divide-y divide-[var(--border)]">{children}</div>
    </section>
  );
}

export type ThemeValue = "system" | "light" | "dark";

export function ThemeSelect({
  value,
  onChange,
}: {
  value: ThemeValue;
  onChange: (value: ThemeValue) => void;
}) {
  return (
    <Segmented
      label="Appearance"
      value={value}
      onValueChange={onChange}
      options={[
        {
          value: "system",
          label: (
            <>
              <Monitor aria-hidden="true" />
              System
            </>
          ),
        },
        {
          value: "light",
          label: (
            <>
              <Sun aria-hidden="true" />
              Light
            </>
          ),
        },
        {
          value: "dark",
          label: (
            <>
              <Moon aria-hidden="true" />
              Dark
            </>
          ),
        },
      ]}
    />
  );
}
