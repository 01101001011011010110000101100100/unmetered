/** Typed access to the Rust commands. The only file that talks to Tauri. */
import { invoke } from "@tauri-apps/api/core";
import type { ThemeValue } from "@unmetered/ui";

export interface Settings {
  theme: ThemeValue;
}

export interface AppInfo {
  version: string;
  /** Unreadable settings were set aside during this start. */
  settingsReset: boolean;
}

export const getSettings = () => invoke<Settings>("get_settings");
export const getAppInfo = () => invoke<AppInfo>("app_info");
export const setTheme = (theme: ThemeValue) =>
  invoke<Settings>("set_theme", { theme });
export const openLogs = () => invoke<void>("open_logs");

/** Commands reject with a plain message written for the user. */
export const errorText = (e: unknown) =>
  typeof e === "string" ? e : "Something went wrong. Try again.";
