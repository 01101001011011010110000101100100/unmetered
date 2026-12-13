import { useCallback, useEffect, useRef, useState } from "react";
import { PdfError, toPdfError } from "../../pdf/errors";
import { PasswordError } from "../../pdfjs";
import type { JobProgress } from "../../worker/client";

export interface JobState {
  running: boolean;
  label: string;
  progress?: number;
  error?: string;
}

export interface JobControls {
  signal: AbortSignal;
  progress: (p: JobProgress) => void;
}

export function messageOf(error: unknown): string {
  if (error instanceof PasswordError) return error.message;
  if (error instanceof PdfError) return error.message;
  if (error instanceof DOMException && error.name === "AbortError")
    return "Cancelled.";
  if (error instanceof Error && /memory|allocation/i.test(error.message))
    return "The browser ran out of memory. Try fewer or smaller files.";
  return toPdfError(error).message;
}

/** One cancellable long task with progress and a clear error. */
export function useJob() {
  const [state, setState] = useState<JobState>({ running: false, label: "" });
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const run = useCallback(
    async <T>(
      label: string,
      task: (controls: JobControls) => Promise<T>,
    ): Promise<T | undefined> => {
      controller.current?.abort();
      const abort = new AbortController();
      controller.current = abort;
      setState({ running: true, label });
      try {
        const result = await task({
          signal: abort.signal,
          progress: (p) =>
            setState({
              running: true,
              label: p.label ?? label,
              progress: p.total > 0 ? p.done / p.total : undefined,
            }),
        });
        if (abort.signal.aborted) throw new PdfError("cancelled");
        setState({ running: false, label: "" });
        return result;
      } catch (error) {
        const cancelled =
          abort.signal.aborted ||
          (error instanceof PdfError && error.code === "cancelled");
        setState({
          running: false,
          label: "",
          error: cancelled ? undefined : messageOf(error),
        });
        return undefined;
      } finally {
        if (controller.current === abort) controller.current = null;
      }
    },
    [],
  );

  const cancel = useCallback(() => controller.current?.abort(), []);
  const clearError = useCallback(
    () => setState((s) => ({ ...s, error: undefined })),
    [],
  );
  return { ...state, run, cancel, clearError };
}
