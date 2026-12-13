import { cn } from "@unmetered/ui";

/** Unmetered mark (lime U on a dark tile) with a page glyph for PDF. */
export function PdfMark({
  size = 28,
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
      <path
        d="M13.4 8.4h3.5l1.9 1.9v5.9h-5.4Z M16.9 8.4v1.9h1.9"
        fill="none"
        stroke="#A3E635"
        strokeOpacity="0.6"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
    </svg>
  );
}
