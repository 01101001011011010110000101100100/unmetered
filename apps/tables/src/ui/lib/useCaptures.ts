import { useCallback, useEffect, useState } from "react";
import {
  listCaptures,
  migrateLegacyCaptures,
  storageEstimate,
  subscribeCaptures,
  type CaptureMeta,
} from "../../storage/captures";
import { errorMessage } from "./format";

let migration: Promise<unknown> | undefined;

/** Imports captures saved by earlier builds, once per page load. */
export function migrateOnce(): Promise<unknown> {
  migration ??= migrateLegacyCaptures({
    get: (keys) => browser.storage.local.get(keys),
    remove: (keys) => browser.storage.local.remove(keys),
  }).catch(() => 0);
  return migration;
}

export function useCaptures() {
  const [captures, setCaptures] = useState<CaptureMeta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [usage, setUsage] = useState<{ usage: number; quota: number } | null>(
    null,
  );
  const load = useCallback(async () => {
    try {
      await migrateOnce();
      setCaptures(await listCaptures());
      setError(null);
      setUsage(await storageEstimate());
    } catch (cause) {
      setError(errorMessage(cause, "Saved tables could not be loaded."));
      setCaptures((current) => current ?? []);
    }
  }, []);
  useEffect(() => {
    void load();
    return subscribeCaptures(() => void load());
  }, [load]);
  return { captures, error, usage, reload: load };
}
