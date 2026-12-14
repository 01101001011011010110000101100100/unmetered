import { ExternalLink, Github, Heart, X } from "lucide-react";
import { useEffect, useState, type MouseEventHandler } from "react";
import { Button, buttonVariants, cn } from "./primitives";
import {
  SUPPORT_LINKS,
  dismissSupportPrompt,
  readSupportState,
  shouldShowPrompt,
  type SupportStore,
} from "./support-state";

export * from "./support-state";

const NEW_TAB = { target: "_blank", rel: "noopener noreferrer" } as const;

/** Permanent, subtle heart link for a header. Opens only on click. */
export function SupportButton({
  size = "icon-sm",
  className,
}: {
  size?: "icon" | "icon-sm" | "icon-xs";
  className?: string;
}) {
  return (
    <a
      href={SUPPORT_LINKS.sponsor}
      {...NEW_TAB}
      aria-label="Support Unmetered Labs on GitHub (opens in a new tab)"
      title="Support Unmetered Labs"
      className={cn(
        buttonVariants({ variant: "ghost", size }),
        "text-accent-fg hover:text-accent-fg",
        className,
      )}
    >
      <Heart aria-hidden="true" />
    </a>
  );
}

/**
 * Whether the one-time prompt should show, read once when the surface opens,
 * so it never appears in the middle of a task.
 */
export function useSupportPrompt(store?: SupportStore | null) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void readSupportState(store === undefined ? undefined : store).then(
      (state) => {
        if (!cancelled) setVisible(shouldShowPrompt(state));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [store]);
  const dismiss = () => {
    setVisible(false);
    void dismissSupportPrompt(store === undefined ? undefined : store);
  };
  return { visible, dismiss };
}

/**
 * One-time inline prompt (not a modal). Renders nothing until the user has
 * succeeded about five times; any of its actions hides it for good.
 */
export function SupportPrompt({
  product,
  layout = "card",
  className,
  store,
}: {
  product: string;
  layout?: "card" | "bar";
  className?: string;
  store?: SupportStore | null;
}) {
  const { visible, dismiss } = useSupportPrompt(store);
  if (!visible) return null;
  const onSupport: MouseEventHandler<HTMLAnchorElement> = () => dismiss();
  const support = (
    <a
      href={SUPPORT_LINKS.sponsor}
      {...NEW_TAB}
      onClick={onSupport}
      className={buttonVariants({ variant: "primary", size: "sm" })}
    >
      <Heart aria-hidden="true" />
      Support on GitHub
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
  const never = (
    <Button
      variant="ghost"
      size="sm"
      className="text-muted hover:text-fg"
      onClick={dismiss}
    >
      Don't show this again
    </Button>
  );
  const close = (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label="Dismiss and don't show again"
      title="Dismiss"
      className="text-muted hover:text-fg"
      onClick={dismiss}
    >
      <X aria-hidden="true" />
    </Button>
  );

  if (layout === "bar")
    return (
      <section
        aria-label={`Support ${product}`}
        className={cn(
          "flex shrink-0 items-center gap-2.5 border-b border-line bg-accent-soft px-3 py-2",
          className,
        )}
      >
        <Heart className="size-4 shrink-0 text-accent-fg" aria-hidden="true" />
        <p className="min-w-0 flex-1 truncate text-[12.5px] text-muted">
          <span className="font-semibold text-fg">Enjoying {product}?</span>{" "}
          It's free and independently developed.
        </p>
        {support}
        {never}
        {close}
      </section>
    );

  return (
    <section
      aria-label={`Support ${product}`}
      className={cn(
        "rounded-xl border border-line bg-surface p-3.5 shadow-xs",
        className,
      )}
    >
      <div className="flex items-start gap-2.5">
        <Heart
          className="mt-0.5 size-4 shrink-0 text-accent-fg"
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <h2 className="text-[13.5px] font-semibold text-fg">
            Enjoying {product}?
          </h2>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
            {product} is free, open source and independently developed. If you
            find it useful, consider supporting its development.
          </p>
        </div>
        {close}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5 pl-6.5">
        {support}
        {never}
      </div>
    </section>
  );
}

const ROWS = [
  {
    href: SUPPORT_LINKS.sponsor,
    icon: Heart,
    title: "Become a sponsor",
    description: "Help keep these tools free for everyone.",
  },
  {
    href: SUPPORT_LINKS.repo,
    icon: Github,
    title: "Star us on GitHub",
    description: "Support us without spending money.",
  },
] as const;

/** Link rows for a settings section; put them inside the app's own card. */
export function SupportLinks({ className }: { className?: string }) {
  return (
    <ul className={cn("divide-y divide-[var(--border)]", className)}>
      {ROWS.map(({ href, icon: Icon, title, description }) => (
        <li key={href}>
          <a
            href={href}
            {...NEW_TAB}
            className="group -mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[var(--ring)]"
          >
            <Icon
              className={cn(
                "size-4 shrink-0",
                Icon === Heart ? "text-accent-fg" : "text-muted",
              )}
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium text-fg">
                {title}
              </span>
              <span className="block text-[12px] text-muted">
                {description}
              </span>
            </span>
            <ExternalLink
              className="size-3.5 shrink-0 text-subtle group-hover:text-fg"
              aria-hidden="true"
            />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Intro line for the settings section. */
export const SUPPORT_TAGLINE =
  "Independent software. No paywalls, no tracking. Supporting us unlocks nothing; every feature is already free.";
