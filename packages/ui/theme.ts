export type Theme = "system" | "light" | "dark";
export const THEME_KEY = "unmetered-theme";

export function parseTheme(value: string | null): Theme {
  return value === "light" || value === "dark" ? value : "system";
}

export function readTheme(preferenceStore: Pick<Storage, "getItem">): Theme {
  try {
    return parseTheme(preferenceStore.getItem(THEME_KEY));
  } catch {
    return "system";
  }
}

export function saveTheme(
  preferenceStore: Pick<Storage, "setItem">,
  theme: Theme,
): boolean {
  try {
    preferenceStore.setItem(THEME_KEY, theme);
    return true;
  } catch {
    return false;
  }
}

/** Applies a preference to the document; "system" follows the OS setting. */
export function applyTheme(
  theme: Theme,
  root: HTMLElement = document.documentElement,
): void {
  root.dataset.theme = theme;
}

/** Effective theme after resolving "system". */
export function resolvedTheme(theme: Theme): "light" | "dark" {
  if (theme !== "system") return theme;
  return typeof matchMedia === "function" &&
    matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}
