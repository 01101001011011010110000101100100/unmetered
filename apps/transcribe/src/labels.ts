import type { Tier } from "./api";

export const TIERS: Record<Tier, { name: string; use: string }> = {
  fast: { name: "Fast", use: "Quick notes and clear speech. Runs on any PC." },
  balanced: { name: "Balanced", use: "Everyday recordings on most PCs." },
  accurate: {
    name: "Maximum accuracy",
    use: "Fewest mistakes. Slow without a graphics card.",
  },
};

/** Every language Whisper knows. */
const CODES =
  "en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ro da hu ta no th ur hr bg lt la mi ml cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl mr pa si km sn yo so af oc ka be tg sd gu am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt haw ln ha ba jw su yue";

const names = new Intl.DisplayNames(["en"], { type: "language" });

export const languageName = (code: string) =>
  // Whisper uses an outdated code for Javanese.
  names.of(code === "jw" ? "jv" : code) ?? code;

export const LANGUAGES = CODES.split(" ")
  .map((code) => ({ code, name: languageName(code) }))
  .sort((a, b) => a.name.localeCompare(b.name));

const day = new Intl.DateTimeFormat("en", {
  weekday: "long",
  day: "numeric",
  month: "long",
});
const dayAndYear = new Intl.DateTimeFormat("en", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

/** "Today", "Yesterday" or a date. */
export const dayName = (ms: number, now = new Date()) => {
  const date = new Date(ms);
  const daysAgo = (days: number) =>
    new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - days,
    ).toDateString() === date.toDateString();
  if (daysAgo(0)) return "Today";
  if (daysAgo(1)) return "Yesterday";
  const format = date.getFullYear() === now.getFullYear() ? day : dayAndYear;
  return format.format(date);
};

/** In the way Windows is set to show times. */
export const timeOfDay = (ms: number) =>
  new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** 1:05 or 1:02:05. */
export const clock = (ms: number) => {
  const seconds = Math.floor(ms / 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(seconds / 3600);
  const m = Math.floor(seconds / 60) % 60;
  return `${h ? `${h}:${two(m)}` : m}:${two(seconds % 60)}`;
};

/** Decimal units, as used by download sites and the model publisher. */
export const size = (bytes: number) =>
  bytes >= 1e9
    ? `${(bytes / 1e9).toFixed(1)} GB`
    : `${Math.round(bytes / 1e6)} MB`;
