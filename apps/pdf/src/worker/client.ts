import { PdfError, type PdfErrorCode } from "../pdf/errors";
import type { OpName, Ops, WorkerMessage } from "./protocol";
import PdfWorker from "./pdf.worker.ts?worker";

export interface JobProgress {
  done: number;
  total: number;
  label?: string;
}

/**
 * Runs one operation in a fresh worker. Aborting the signal terminates the
 * worker (real cancellation) and rejects with a "cancelled" PdfError.
 */
export function runJob<K extends OpName>(
  op: K,
  input: Ops[K]["in"],
  options: { signal?: AbortSignal; onProgress?: (p: JobProgress) => void } = {},
): Promise<Ops[K]["out"]> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new PdfError("cancelled"));
      return;
    }
    const worker = new PdfWorker({ name: "unmetered-pdf" });
    const finish = () => {
      worker.terminate();
      options.signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      finish();
      reject(new PdfError("cancelled"));
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });
    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      const message = event.data;
      if (message.type === "progress") options.onProgress?.(message);
      else if (message.type === "done") {
        finish();
        resolve(message.result as Ops[K]["out"]);
      } else {
        finish();
        reject(new PdfError(message.code as PdfErrorCode, message.message));
      }
    };
    worker.onerror = (event) => {
      event.preventDefault();
      finish();
      reject(
        new PdfError(
          "internal",
          "The PDF engine stopped unexpectedly. The file may be too large for available memory.",
        ),
      );
    };
    worker.postMessage({ op, input });
  });
}
