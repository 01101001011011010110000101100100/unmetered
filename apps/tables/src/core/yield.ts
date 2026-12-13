const now =
  typeof performance !== "undefined" && typeof performance.now === "function"
    ? () => performance.now()
    : () => Date.now();

/** Yields to the event loop without the 4 ms nested setTimeout clamp. */
export function yieldToEventLoop(): Promise<void> {
  if (typeof MessageChannel === "function") {
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        resolve();
      };
      channel.port2.postMessage(null);
    });
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Cooperative time slicing: long loops call `tick()` often; it only yields
 * once the time budget is spent, and throws an AbortError when cancelled.
 */
export function createYielder(signal?: AbortSignal, budgetMs = 12) {
  let sliceStart = now();
  return {
    /** Callers decide how often to tick; each tick checks the clock. */
    async tick(): Promise<boolean> {
      signal?.throwIfAborted();
      if (now() - sliceStart < budgetMs) return false;
      await yieldToEventLoop();
      signal?.throwIfAborted();
      sliceStart = now();
      return true;
    },
    async force(): Promise<void> {
      signal?.throwIfAborted();
      await yieldToEventLoop();
      signal?.throwIfAborted();
      sliceStart = now();
    },
    check(): void {
      signal?.throwIfAborted();
    },
  };
}

export function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name: unknown }).name === "AbortError"
  );
}
