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
