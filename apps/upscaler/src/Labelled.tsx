import type { ReactNode } from "react";

/** A control with its name above it. */
export function Labelled({
  text,
  children,
}: {
  text: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col items-start gap-1.5">
      <span className="text-[11.5px] font-medium text-muted" aria-hidden="true">
        {text}
      </span>
      {children}
    </div>
  );
}
