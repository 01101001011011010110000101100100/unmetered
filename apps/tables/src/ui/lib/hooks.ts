import {
  applyTheme,
  readTheme,
  saveTheme,
  type Theme,
} from "@unmetered/ui/theme";
import { useCallback, useEffect, useState } from "react";
import { DEFAULT_EXPORT_SETTINGS, type ExportSettings } from "../../export";
import { loadExportSettings, saveExportSettings } from "../../storage/settings";

/** Theme preference stored locally (synchronously, to avoid a flash). */
export function useTheme(): [Theme, (theme: Theme) => boolean] {
  const [theme, setTheme] = useState<Theme>(() =>
    readTheme(window.localStorage),
  );
  useEffect(() => applyTheme(theme), [theme]);
  useEffect(() => {
    // Keep popup and workspace tabs in sync.
    const sync = (event: StorageEvent) => {
      if (event.key === "unmetered-theme")
        setTheme(readTheme(window.localStorage));
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  const update = useCallback((next: Theme) => {
    setTheme(next);
    return saveTheme(window.localStorage, next);
  }, []);
  return [theme, update];
}

export function useExportSettings(): [
  ExportSettings,
  (next: ExportSettings) => void,
] {
  const [settings, setSettings] = useState<ExportSettings>(
    DEFAULT_EXPORT_SETTINGS,
  );
  useEffect(() => {
    let active = true;
    void loadExportSettings().then((loaded) => active && setSettings(loaded));
    return () => {
      active = false;
    };
  }, []);
  const update = useCallback((next: ExportSettings) => {
    setSettings(next);
    void saveExportSettings(next);
  }, []);
  return [settings, update];
}

/** Debounced value for expensive derived work such as searching 100k rows. */
export function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}
