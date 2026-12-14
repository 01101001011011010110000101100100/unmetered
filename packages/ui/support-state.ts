/**
 * Optional-donation state shared by every Unmetered extension. No React here
 * so background service workers can import it ("@unmetered/ui/support-state").
 *
 * Rules (owner decision, 2026-12-14):
 * - A permanent, subtle support link is always available.
 * - One inline prompt, shown only after about five successful uses, never on
 *   install, and never again once dismissed.
 * - Nothing is gated; supporting unlocks nothing. Links open only on click.
 *
 * State lives in this extension's own storage (chrome.storage.local, or the
 * extension page's localStorage where the extension has no "storage"
 * permission). It is a counter and a flag; it is never sent anywhere.
 */

export const SUPPORT_LINKS = {
  /** GitHub Sponsors profile of the repository owner. */
  sponsor: "https://github.com/sponsors/01101001011011010110000101100100",
  repo: "https://github.com/01101001011011010110000101100100/unmetered",
} as const;

export const SUPPORT_KEY = "unmetered-support";
export const PROMPT_AFTER_USES = 5;
/** Counting stops here; the exact number past the threshold never matters. */
const MAX_USES = 1000;

export interface SupportState {
  v: 1;
  /** Successful uses counted so far (exports, downloads, finished sessions…). */
  uses: number;
  /** The prompt was dismissed or acted on; it never shows again. */
  dismissed: boolean;
}

export const INITIAL_SUPPORT_STATE: SupportState = {
  v: 1,
  uses: 0,
  dismissed: false,
};

/** Accepts anything read from storage; malformed values start fresh. */
export function parseSupportState(raw: unknown): SupportState {
  if (!raw || typeof raw !== "object") return INITIAL_SUPPORT_STATE;
  const value = raw as Partial<Record<keyof SupportState, unknown>>;
  const uses =
    typeof value.uses === "number" && Number.isFinite(value.uses)
      ? Math.min(MAX_USES, Math.max(0, Math.floor(value.uses)))
      : 0;
  return { v: 1, uses, dismissed: value.dismissed === true };
}

export function withUse(state: SupportState): SupportState {
  if (state.dismissed || state.uses >= MAX_USES) return state;
  return { ...state, uses: state.uses + 1 };
}

export function withDismissed(state: SupportState): SupportState {
  return state.dismissed ? state : { ...state, dismissed: true };
}

export function shouldShowPrompt(state: SupportState): boolean {
  return !state.dismissed && state.uses >= PROMPT_AFTER_USES;
}

export interface SupportStore {
  read(): Promise<unknown>;
  write(state: SupportState): Promise<void>;
}

interface ChromeStorageArea {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

function chromeArea(): ChromeStorageArea | null {
  const chrome = (
    globalThis as { chrome?: { storage?: { local?: ChromeStorageArea } } }
  ).chrome;
  return chrome?.storage?.local ?? null;
}

export function storageAreaStore(area: ChromeStorageArea): SupportStore {
  return {
    read: async () => (await area.get(SUPPORT_KEY))[SUPPORT_KEY],
    write: (state) => area.set({ [SUPPORT_KEY]: state }),
  };
}

export function webStorageStore(
  web: Pick<Storage, "getItem" | "setItem">,
): SupportStore {
  return {
    read: async () => {
      const text = web.getItem(SUPPORT_KEY);
      if (!text) return undefined;
      try {
        return JSON.parse(text) as unknown;
      } catch {
        return undefined;
      }
    },
    write: async (state) => web.setItem(SUPPORT_KEY, JSON.stringify(state)),
  };
}

/**
 * chrome.storage.local when this context has it (extension pages and
 * content scripts of extensions with "storage"), otherwise the extension
 * page's own localStorage. Null when neither exists.
 */
export function defaultSupportStore(): SupportStore | null {
  const area = chromeArea();
  if (area) return storageAreaStore(area);
  try {
    if (typeof localStorage !== "undefined")
      return webStorageStore(localStorage);
  } catch {
    // Storage access can throw (e.g. disabled storage); treat as unavailable.
  }
  return null;
}

export async function readSupportState(
  store: SupportStore | null = defaultSupportStore(),
): Promise<SupportState> {
  if (!store) return INITIAL_SUPPORT_STATE;
  try {
    return parseSupportState(await store.read());
  } catch {
    return INITIAL_SUPPORT_STATE;
  }
}

async function update(
  store: SupportStore | null,
  change: (state: SupportState) => SupportState,
): Promise<SupportState> {
  const current = await readSupportState(store);
  const next = change(current);
  if (store && next !== current) {
    try {
      await store.write(next);
    } catch {
      // Best effort: a lost count only delays an optional prompt.
    }
  }
  return next;
}

/** Call after something the user wanted actually worked. Never throws. */
export function recordSuccessfulUse(
  store: SupportStore | null = defaultSupportStore(),
): Promise<SupportState> {
  return update(store, withUse);
}

/** Hides the prompt for good. Never throws. */
export function dismissSupportPrompt(
  store: SupportStore | null = defaultSupportStore(),
): Promise<SupportState> {
  return update(store, withDismissed);
}
