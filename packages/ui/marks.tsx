import { useId, type ReactNode } from "react";
import { cn } from "./primitives";

export type Product =
  | "tables"
  | "inspect"
  | "pdf"
  | "focus"
  | "transcribe"
  | "voice"
  | "upscaler";

const WHITE = "#eef0f3";
const LIME = "#a3e635";
const GREY = "#6b7280";
const INK = "#0d1017";

/**
 * Vector versions of the product icons (apps/<app>/assets/icon.png), for
 * use inside the extension UI. Inline SVG so they stay sharp at any size
 * and render inside Inspect's shadow root on any page, whatever its CSP.
 */
const GLYPHS: Record<Product, ReactNode> = {
  // 3x3 grid, middle row highlighted.
  tables: (
    <>
      <rect x="7" y="13" width="18" height="6" fill={LIME} />
      <g fill="none" stroke={WHITE} strokeWidth="1.3">
        <rect x="7" y="7" width="18" height="18" rx="3" />
        <path d="M13 7v18M19 7v18M7 13h18M7 19h18" />
      </g>
    </>
  ),
  // Browser window with a magnifier over a selected element.
  inspect: (
    <>
      <rect
        x="7"
        y="6"
        width="18"
        height="20"
        rx="3"
        fill={INK}
        stroke={WHITE}
        strokeWidth="1.25"
      />
      <g fill={LIME}>
        <circle cx="10.1" cy="8.6" r="0.6" />
        <circle cx="11.8" cy="8.6" r="0.6" />
        <circle cx="13.5" cy="8.6" r="0.6" />
      </g>
      <path
        d="M7.6 10.6h16.8M19 14h3.6M19.5 16h3.1M19.5 18h3.1"
        stroke={GREY}
        strokeWidth="0.8"
        strokeLinecap="round"
      />
      <rect
        x="11.2"
        y="14.6"
        width="4.6"
        height="3.6"
        rx="0.4"
        fill={LIME}
        fillOpacity="0.3"
        stroke={LIME}
        strokeWidth="0.5"
      />
      <circle
        cx="13.5"
        cy="16.4"
        r="4.6"
        fill="none"
        stroke={LIME}
        strokeWidth="1.1"
      />
      <path
        d="M16.8 19.7l2.8 2.9"
        stroke={LIME}
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </>
  ),
  // Page with a lime folded corner and a "PDF" label.
  pdf: (
    <>
      <path
        d="M10.1 6H18.25L24 11.75V23.9A2.1 2.1 0 0 1 21.9 26H10.1A2.1 2.1 0 0 1 8 23.9V8.1A2.1 2.1 0 0 1 10.1 6Z"
        fill={INK}
        stroke={WHITE}
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
      <path
        d="M18.25 6v4.4a1.35 1.35 0 0 0 1.35 1.35H24"
        fill="none"
        stroke={WHITE}
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
      <path d="M19.4 7.6l3 3h-2.4a.6.6 0 0 1-.6-.6Z" fill={LIME} />
      <path
        d="M11.5 11.4h6.5M11.5 13.7h9.3"
        stroke={GREY}
        strokeWidth="1"
        strokeLinecap="round"
      />
      <rect x="10.4" y="17.2" width="11.2" height="6" rx="1.4" fill={LIME} />
      <text
        x="16"
        y="21.6"
        textAnchor="middle"
        fontFamily="Inter, system-ui, sans-serif"
        fontWeight="800"
        fontSize="4"
        fill={INK}
      >
        PDF
      </text>
    </>
  ),
  // Viewfinder brackets around a lime dot.
  focus: (
    <>
      <path
        d="M7.8 13V10.4A2.6 2.6 0 0 1 10.4 7.8H13M19 7.8h2.6A2.6 2.6 0 0 1 24.2 10.4V13M24.2 19v2.6A2.6 2.6 0 0 1 21.6 24.2H19M13 24.2H10.4A2.6 2.6 0 0 1 7.8 21.6V19"
        fill="none"
        stroke={WHITE}
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="16" cy="16" r="2.4" fill={LIME} />
    </>
  ),
  // Sound wave with the loudest bar highlighted.
  transcribe: (
    <g strokeWidth="2.2" strokeLinecap="round">
      <path d="M8 14.2v3.6M12 11v10M20 11v10M24 14.2v3.6" stroke={WHITE} />
      <path d="M16 7.6v16.8" stroke={LIME} />
    </g>
  ),
  // Speech bubble with a sound wave inside.
  voice: (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path
        d="M10 7h12a3 3 0 0 1 3 3v8.4a3 3 0 0 1-3 3h-5.6L12 25.2v-3.8h-2a3 3 0 0 1-3-3V10a3 3 0 0 1 3-3Z"
        stroke={WHITE}
        strokeWidth="1.5"
      />
      <path
        d="M12.2 13v2.4M16 11v6.4M19.8 13v2.4"
        stroke={LIME}
        strokeWidth="2"
      />
    </g>
  ),
  // Small square growing into a large one.
  upscaler: (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path
        d="M7 13v-3a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3h-3"
        stroke={WHITE}
        strokeWidth="1.5"
      />
      <rect x="7" y="16.5" width="8.5" height="8.5" rx="2" fill={LIME} />
      <path d="M17 15l3.8-3.8M17 11.2h3.8V15" stroke={LIME} strokeWidth="1.8" />
    </g>
  ),
};

export function ProductMark({
  product,
  size = 24,
  className,
}: {
  product: Product;
  size?: number;
  className?: string;
}) {
  // Ids must be unique per instance: several marks can share a document.
  const id = useId().replace(/:/g, "");
  const glow = size >= 40;
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      aria-hidden="true"
      className={cn("shrink-0", className)}
    >
      <defs>
        <linearGradient id={`${id}bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#1e2431" />
          <stop offset="0.55" stopColor="#121621" />
          <stop offset="1" stopColor="#0c0f18" />
        </linearGradient>
        {glow && (
          <filter id={`${id}glow`} x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur in="SourceAlpha" stdDeviation="0.6" result="b" />
            <feFlood floodColor={LIME} floodOpacity="0.55" />
            <feComposite operator="in" in2="b" result="g" />
            <feMerge>
              <feMergeNode in="g" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        )}
      </defs>
      <rect width="32" height="32" rx="7.9" fill={`url(#${id}bg)`} />
      <rect
        x="0.4"
        y="0.4"
        width="31.2"
        height="31.2"
        rx="7.5"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.09"
        strokeWidth="0.8"
      />
      <g filter={glow ? `url(#${id}glow)` : undefined}>{GLYPHS[product]}</g>
    </svg>
  );
}

/** Tables mark; kept under its original name for existing callers. */
export function Logo(props: { size?: number; className?: string }) {
  return <ProductMark product="tables" {...props} />;
}
