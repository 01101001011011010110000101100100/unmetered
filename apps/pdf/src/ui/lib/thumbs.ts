import type { PDFDocumentProxy } from "../../pdfjs";

/**
 * Renders page thumbnails with bounded concurrency and caches them as blob
 * URLs (LRU), so scrolling a 500-page grid stays responsive.
 */
const CONCURRENCY = 3;
const CACHE_LIMIT = 600;
const cache = new Map<string, string>();
const pending = new Map<string, Promise<string>>();
const queue: (() => void)[] = [];
let active = 0;

function schedule<T>(task: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const start = () => {
      active++;
      task()
        .then(resolve, reject)
        .finally(() => {
          active--;
          queue.shift()?.();
        });
    };
    if (active < CONCURRENCY) start();
    else queue.push(start);
  });
}

function remember(key: string, url: string) {
  cache.set(key, url);
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value as string;
    URL.revokeObjectURL(cache.get(oldest)!);
    cache.delete(oldest);
  }
}

export function thumbKey(
  docId: string,
  version: number,
  index: number,
  width: number,
) {
  return `${docId}:${version}:${index}:${width}`;
}

export function cachedThumb(key: string): string | undefined {
  const url = cache.get(key);
  if (url) {
    cache.delete(key);
    cache.set(key, url);
  }
  return url;
}

/** Thumbnail of page `index` (0-based), `width` CSS px wide at 2x density. */
export function renderThumb(
  proxy: PDFDocumentProxy,
  key: string,
  index: number,
  width: number,
): Promise<string> {
  const hit = cachedThumb(key);
  if (hit) return Promise.resolve(hit);
  const inflight = pending.get(key);
  if (inflight) return inflight;
  const job = schedule(async () => {
    const page = await proxy.getPage(index + 1);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(4, (width * 2) / Math.max(1, base.width));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("Canvas is unavailable.");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({
      canvasContext: context,
      canvas,
      viewport,
    } as Parameters<typeof page.render>[0]).promise;
    page.cleanup();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85),
    );
    if (!blob) throw new Error("Thumbnail failed.");
    const url = URL.createObjectURL(blob);
    remember(key, url);
    return url;
  }).finally(() => pending.delete(key));
  pending.set(key, job);
  return job;
}
