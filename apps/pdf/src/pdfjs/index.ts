// pdf.js setup. The legacy build is used because the modern build calls
// JavaScript built-ins (Map.getOrInsertComputed, Math.sumPrecise) that
// current Chrome releases may not have yet. Everything is bundled: the worker
// comes from the package and fonts/cmaps/wasm are copied into the extension.
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type {
  PDFDocumentProxy,
  PDFPageProxy,
  RenderTask,
} from "pdfjs-dist/types/src/display/api";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { LIMITS } from "../core/limits";
import { renderScale } from "../core/geometry";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export type { PDFDocumentProxy, PDFPageProxy };

const asset = (dir: string) => new URL(`/pdfjs/${dir}/`, location.href).href;

export class PasswordError extends Error {
  constructor(readonly incorrect: boolean) {
    super(incorrect ? "Incorrect password." : "This PDF needs a password.");
    this.name = "PasswordError";
  }
}

/**
 * Opens a PDF for viewing and rendering. Scripting, XFA and eval are off;
 * pdf.js never runs document JavaScript in this setup.
 */
export async function openDocument(
  bytes: Uint8Array,
  password?: string,
): Promise<PDFDocumentProxy> {
  const task = pdfjs.getDocument({
    // pdf.js transfers (detaches) the buffer it is given.
    data: bytes.slice(),
    password,
    cMapUrl: asset("cmaps"),
    cMapPacked: true,
    standardFontDataUrl: asset("standard_fonts"),
    wasmUrl: asset("wasm"),
    iccUrl: asset("iccs"),
    enableXfa: false,
    isEvalSupported: false,
    stopAtErrors: false,
    maxImageSize: LIMITS.maxRenderPixels,
    verbosity: 0,
  } as Parameters<typeof pdfjs.getDocument>[0]);
  let needsPassword: PasswordError | null = null;
  task.onPassword = (_update: unknown, reason: number) => {
    needsPassword = new PasswordError(
      reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD,
    );
    void task.destroy();
  };
  try {
    return await task.promise;
  } catch (error) {
    if (needsPassword) throw needsPassword;
    if (error instanceof Error && error.name === "PasswordException")
      throw new PasswordError(/incorrect/i.test(error.message));
    throw error;
  }
}

/** pdf.js reports permissions only for encrypted files. */
export async function isEncrypted(doc: PDFDocumentProxy): Promise<boolean> {
  try {
    return (await doc.getPermissions()) !== null;
  } catch {
    return false;
  }
}

export interface Rendered {
  canvas: HTMLCanvasElement;
  /** Points to pixels. */
  scale: number;
  clamped: boolean;
}

/** Renders a page into a new canvas at `dpi`, within the pixel limits. */
export async function renderPage(
  page: PDFPageProxy,
  dpi: number,
  signal?: AbortSignal,
  extraRotation = 0,
): Promise<Rendered> {
  const base = page.getViewport({
    scale: 1,
    rotation: page.rotate + extraRotation,
  });
  const plan = renderScale(base.width, base.height, dpi);
  const viewport = page.getViewport({
    scale: plan.scale,
    rotation: page.rotate + extraRotation,
  });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("Canvas is unavailable.");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  const task: RenderTask = page.render({
    canvasContext: context,
    canvas,
    viewport,
    annotationMode: pdfjs.AnnotationMode.ENABLE_FORMS,
  } as Parameters<PDFPageProxy["render"]>[0]);
  const abort = () => task.cancel();
  signal?.addEventListener("abort", abort, { once: true });
  try {
    await task.promise;
  } finally {
    signal?.removeEventListener("abort", abort);
  }
  return { canvas, scale: plan.scale, clamped: plan.clamped };
}

export function canvasToBytes(
  canvas: HTMLCanvasElement,
  type: "image/png" | "image/jpeg",
  quality?: number,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob
          ? blob.arrayBuffer().then((b) => resolve(new Uint8Array(b)), reject)
          : reject(new Error("The page image could not be encoded.")),
      type,
      quality,
    ),
  );
}

export const { Util } = pdfjs;

/** Releases a document and its worker resources. */
export function closeDocument(doc: PDFDocumentProxy | null | undefined) {
  if (!doc) return;
  void doc.loadingTask.destroy().catch(() => undefined);
}
