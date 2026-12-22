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

export { clock, dayName, timeOfDay } from "@unmetered/ui/time";
