import { useEffect, useState, type ReactNode } from "react";
import { PageThumb } from "./components";
import type { OpenDoc } from "./docs";

export const CSS_FONTS = {
  helvetica: { family: "Helvetica, Arial, sans-serif", weight: 400 },
  "helvetica-bold": { family: "Helvetica, Arial, sans-serif", weight: 700 },
  times: { family: '"Times New Roman", Times, serif', weight: 400 },
  courier: { family: '"Courier New", Courier, monospace', weight: 400 },
} as const;

let measureCanvas: HTMLCanvasElement | null = null;
/** Approximate width of text in points using the browser's fonts. */
export function measureText(
  text: string,
  size: number,
  font: keyof typeof CSS_FONTS,
) {
  measureCanvas ??= document.createElement("canvas");
  const context = measureCanvas.getContext("2d");
  if (!context) return text.length * size * 0.55;
  const f = CSS_FONTS[font];
  context.font = `${f.weight} ${size}px ${f.family}`;
  return context.measureText(text).width;
}

/** Visual page size (points, after /Rotate). */
export function usePageSize(doc: OpenDoc, index: number) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(
    null,
  );
  useEffect(() => {
    let live = true;
    doc.proxy
      ?.getPage(index + 1)
      .then((page) => {
        const view = page.getViewport({ scale: 1 });
        if (live) setSize({ width: view.width, height: view.height });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [doc.proxy, index]);
  return size;
}

/**
 * A page image with an overlay whose children are positioned in page points
 * (they receive `scale` = CSS px per point).
 */
export function PagePreview({
  doc,
  index,
  width,
  children,
}: {
  doc: OpenDoc;
  index: number;
  width: number;
  children: (
    scale: number,
    size: { width: number; height: number },
  ) => ReactNode;
}) {
  const size = usePageSize(doc, index);
  if (!size)
    return (
      <div
        className="mx-auto animate-pulse rounded bg-elevated"
        style={{ width, height: width * 1.3 }}
      />
    );
  const scale = width / size.width;
  const height = size.height * scale;
  return (
    <div
      className="relative mx-auto overflow-hidden border border-line bg-white shadow-xs"
      style={{ width, height }}
    >
      <PageThumb
        doc={doc}
        index={index}
        width={width}
        className="!h-full [&_img]:!max-h-none [&_img]:size-full [&_img]:border-0 [&_img]:shadow-none"
      />
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        {children(scale, size)}
      </div>
    </div>
  );
}
