/** Minimal external store consumed by React through useSyncExternalStore. */
import { useSyncExternalStore } from "react";
import { DEFAULT_SETTINGS, type Settings } from "../core/settings";
import type { RuleReport } from "./rules";
import type { PageReport } from "./scan";
import type { ElementInfo } from "./snapshot";

export type Tab =
  | "overview"
  | "element"
  | "colors"
  | "type"
  | "assets"
  | "contrast"
  | "settings";

export interface Toast {
  id: number;
  message: string;
  tone: "success" | "error" | "info";
}

export interface ScanState {
  status: "idle" | "running" | "done" | "error";
  progress: number;
  error?: string;
  report?: PageReport;
}

export interface LocateState {
  ids: number[];
  index: number;
  title: string;
  missing: boolean;
}

export interface JobState {
  label: string;
  done: number;
  total: number;
}

export interface State {
  minimized: boolean;
  inspecting: boolean;
  tab: Tab;
  selection: ElementInfo | null;
  rules: RuleReport | null;
  scan: ScanState;
  settings: Settings;
  theme: "light" | "dark";
  locate: LocateState | null;
  toast: Toast | null;
  picked: string[];
  job: JobState | null;
}

export const initialState = (): State => ({
  minimized: false,
  inspecting: true,
  tab: "overview",
  selection: null,
  rules: null,
  scan: { status: "idle", progress: 0 },
  settings: DEFAULT_SETTINGS,
  theme: "dark",
  locate: null,
  toast: null,
  picked: [],
  job: null,
});

export function createStore(initial: State) {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(patch: Partial<State> | ((s: State) => Partial<State>)) {
      const next = typeof patch === "function" ? patch(state) : patch;
      state = { ...state, ...next };
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type Store = ReturnType<typeof createStore>;

export function useStore<T>(store: Store, select: (state: State) => T): T {
  return useSyncExternalStore(store.subscribe, () => select(store.get()));
}
