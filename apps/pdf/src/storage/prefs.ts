/** Preferences in the extension page's localStorage (no permission needed). */
export interface Prefs {
  recentFiles: boolean;
  imageFormat: "png" | "jpg";
  imageDpi: number;
}

const KEY = "unmetered-pdf-prefs";
export const DEFAULT_PREFS: Prefs = {
  recentFiles: false,
  imageFormat: "png",
  imageDpi: 150,
};

export function parsePrefs(raw: string | null): Prefs {
  if (!raw) return { ...DEFAULT_PREFS };
  try {
    const value = JSON.parse(raw) as Partial<Prefs>;
    return {
      recentFiles: value.recentFiles === true,
      imageFormat: value.imageFormat === "jpg" ? "jpg" : "png",
      imageDpi:
        typeof value.imageDpi === "number" &&
        value.imageDpi >= 36 &&
        value.imageDpi <= 600
          ? Math.round(value.imageDpi)
          : DEFAULT_PREFS.imageDpi,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function loadPrefs(
  store: Pick<Storage, "getItem"> = localStorage,
): Prefs {
  try {
    return parsePrefs(store.getItem(KEY));
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(
  prefs: Prefs,
  store: Pick<Storage, "setItem"> = localStorage,
): void {
  try {
    store.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // Private mode or full storage: preferences just do not persist.
  }
}
