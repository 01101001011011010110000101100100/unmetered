import { describe, expect, it } from "vitest";
import {
  INITIAL_SUPPORT_STATE,
  PROMPT_AFTER_USES,
  SUPPORT_KEY,
  SUPPORT_LINKS,
  defaultSupportStore,
  dismissSupportPrompt,
  parseSupportState,
  readSupportState,
  recordSuccessfulUse,
  shouldShowPrompt,
  storageAreaStore,
  webStorageStore,
  withDismissed,
  withUse,
  type SupportState,
  type SupportStore,
} from "./support-state";

function memoryStore(initial?: unknown) {
  let value = initial;
  let writes = 0;
  const store: SupportStore = {
    read: async () => value,
    write: async (state) => {
      writes++;
      value = structuredClone(state);
    },
  };
  return { store, get: () => value, writes: () => writes };
}

describe("support state", () => {
  it("never prompts on install", () => {
    expect(shouldShowPrompt(INITIAL_SUPPORT_STATE)).toBe(false);
  });

  it("prompts only after five successful uses", () => {
    let state = INITIAL_SUPPORT_STATE;
    for (let i = 1; i < PROMPT_AFTER_USES; i++) {
      state = withUse(state);
      expect(shouldShowPrompt(state)).toBe(false);
    }
    state = withUse(state);
    expect(state.uses).toBe(5);
    expect(shouldShowPrompt(state)).toBe(true);
  });

  it("never prompts again once dismissed, however many uses follow", () => {
    let state = withDismissed({ v: 1, uses: 7, dismissed: false });
    for (let i = 0; i < 50; i++) state = withUse(state);
    expect(shouldShowPrompt(state)).toBe(false);
    expect(state.uses).toBe(7);
  });

  it("caps the counter", () => {
    expect(withUse({ v: 1, uses: 1000, dismissed: false }).uses).toBe(1000);
  });

  it.each<[unknown, SupportState]>([
    [undefined, INITIAL_SUPPORT_STATE],
    [null, INITIAL_SUPPORT_STATE],
    ["5", INITIAL_SUPPORT_STATE],
    [[], { v: 1, uses: 0, dismissed: false }],
    [{ uses: -3 }, { v: 1, uses: 0, dismissed: false }],
    [{ uses: Number.NaN }, { v: 1, uses: 0, dismissed: false }],
    [{ uses: 1e12 }, { v: 1, uses: 1000, dismissed: false }],
    [
      { uses: 2.9, dismissed: "yes" },
      { v: 1, uses: 2, dismissed: false },
    ],
    [
      { v: 9, uses: 6, dismissed: true },
      { v: 1, uses: 6, dismissed: true },
    ],
  ])("parses %j defensively", (raw, expected) => {
    expect(parseSupportState(raw)).toEqual(expected);
  });

  it("records uses and dismissal through a store", async () => {
    const mem = memoryStore();
    for (let i = 0; i < 5; i++) await recordSuccessfulUse(mem.store);
    expect(shouldShowPrompt(await readSupportState(mem.store))).toBe(true);
    await dismissSupportPrompt(mem.store);
    await recordSuccessfulUse(mem.store);
    expect(mem.get()).toEqual({ v: 1, uses: 5, dismissed: true });
    // Nothing changes after dismissal, so nothing is written.
    const writes = mem.writes();
    await recordSuccessfulUse(mem.store);
    await dismissSupportPrompt(mem.store);
    expect(mem.writes()).toBe(writes);
  });

  it("never throws when storage fails or is missing", async () => {
    const broken: SupportStore = {
      read: () => Promise.reject(new Error("quota")),
      write: () => Promise.reject(new Error("quota")),
    };
    await expect(recordSuccessfulUse(broken)).resolves.toEqual({
      v: 1,
      uses: 1,
      dismissed: false,
    });
    await expect(dismissSupportPrompt(null)).resolves.toMatchObject({
      dismissed: true,
    });
    expect(await readSupportState(null)).toEqual(INITIAL_SUPPORT_STATE);
  });

  it("round-trips through web storage and ignores corrupt JSON", async () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    };
    const store = webStorageStore(storage);
    await recordSuccessfulUse(store);
    expect(JSON.parse(data.get(SUPPORT_KEY)!)).toEqual({
      v: 1,
      uses: 1,
      dismissed: false,
    });
    data.set(SUPPORT_KEY, "{not json");
    expect(await readSupportState(store)).toEqual(INITIAL_SUPPORT_STATE);
  });

  it("uses chrome.storage.local when present", async () => {
    const items: Record<string, unknown> = {};
    const area = {
      get: async (key: string) => ({ [key]: items[key] }),
      set: async (next: Record<string, unknown>) =>
        void Object.assign(items, next),
    };
    const g = globalThis as { chrome?: unknown };
    const before = g.chrome;
    g.chrome = { storage: { local: area } };
    try {
      await recordSuccessfulUse(defaultSupportStore());
      expect(items[SUPPORT_KEY]).toEqual({ v: 1, uses: 1, dismissed: false });
    } finally {
      g.chrome = before;
    }
    await recordSuccessfulUse(storageAreaStore(area));
    expect(items[SUPPORT_KEY]).toMatchObject({ uses: 2 });
  });

  it("links only to the project's own GitHub pages over https", () => {
    for (const url of Object.values(SUPPORT_LINKS))
      expect(url).toMatch(
        /^https:\/\/github\.com\/(sponsors\/)?01101001011011010110000101100100(\/unmetered)?$/,
      );
  });
});
