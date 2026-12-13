import {
  DEFAULT_EXPORT_SETTINGS,
  parseExportSettings,
  type ExportSettings,
} from "../export";

const KEY = "exportSettings";

/** Export preferences live in chrome.storage.local; they contain no page data. */
export async function loadExportSettings(): Promise<ExportSettings> {
  try {
    const stored = await browser.storage.local.get(KEY);
    return parseExportSettings(stored[KEY]);
  } catch {
    return DEFAULT_EXPORT_SETTINGS;
  }
}

export async function saveExportSettings(
  settings: ExportSettings,
): Promise<boolean> {
  try {
    await browser.storage.local.set({ [KEY]: settings });
    return true;
  } catch {
    return false;
  }
}
