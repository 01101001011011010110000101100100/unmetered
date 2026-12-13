import { cn } from "@unmetered/ui";

/** Unmetered Labs mark (lime U on a dark tile) with an inspect crosshair glyph. */
export function InspectLogo({
  size = 24,
  className,
}: {
  size?: number;
  className?: string;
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
      <circle
        cx="16"
        cy="12.6"
        r="2.1"
        fill="none"
        stroke="#A3E635"
        strokeOpacity="0.6"
        strokeWidth="1.3"
      />
      <path
        d="M16 8.6v1.4M16 15.2v1.4M12 12.6h1.4M18.6 12.6H20"
        stroke="#A3E635"
        strokeOpacity="0.6"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}
