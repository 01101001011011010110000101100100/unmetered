import { applyTheme, readTheme, THEME_KEY } from "@unmetered/ui/theme";
import { useEffect, useState } from "react";
import type { Request } from "../core/messages";
import {
  derive,
  readSnapshot,
  send,
  SESSION_KEYS,
  type RulesInfo,
  type Snapshot,
  type View,
} from "../state";

export interface Live extends Snapshot, View {
  now: number;
  rules: RulesInfo | null;
}

/**
 * Reads stored state, re-renders on every storage change and, while
 * `tick` is on, once a second (for countdowns). Returns null until loaded,
 * or an Error if storage could not be read.
 */
export function useLive(tick = true): Live | Error | null {
  const [snapshot, setSnapshot] = useState<Snapshot | Error | null>(null);
  const [rules, setRules] = useState<RulesInfo | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      readSnapshot(Date.now()).then(
        (next) => !cancelled && setSnapshot(next),
        (error: unknown) =>
          !cancelled &&
          setSnapshot(
            error instanceof Error ? error : new Error(String(error)),
          ),
      );
    const loadRules = () =>
      browser.storage.session
        .get(SESSION_KEYS.rulesInfo)
        .then(
          (stored) =>
            !cancelled &&
            setRules((stored[SESSION_KEYS.rulesInfo] as RulesInfo) ?? null),
        )
        .catch(() => undefined);
    void load();
    void loadRules();
    const onChange = (_changes: unknown, area: string) => {
      if (area === "local" || area === "session") {
        void load();
        void loadRules();
      }
    };
    browser.storage.onChanged.addListener(onChange);
    return () => {
      cancelled = true;
      browser.storage.onChanged.removeListener(onChange);
    };
  }, []);

  useEffect(() => {
    if (!tick) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [tick]);

  if (snapshot === null || snapshot instanceof Error) return snapshot;
  return { ...snapshot, ...derive(snapshot, now), now, rules };
}

/** Follows theme changes made in another extension page. */
export function useThemeSync() {
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === THEME_KEY) applyTheme(readTheme(localStorage));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
}

export { send };
export type { Request };

/** Opens the options page at a section. */
export function openOptions(section?: string) {
  const url =
    browser.runtime.getURL("/options.html") + (section ? `#${section}` : "");
  void browser.tabs.create({ url });
}
