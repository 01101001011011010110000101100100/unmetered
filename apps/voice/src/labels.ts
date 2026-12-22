import type { ModelId } from "./api";

export const MODELS: Record<
  ModelId,
  { name: string; use: string; source: string }
> = {
  small: {
    name: "Small",
    use: "Ready-made voices. Fast on any PC.",
    source: "Kokoro 82M",
  },
  expressive: {
    name: "Expressive",
    use: "Nine ready-made voices that follow directions such as “whispering”.",
    source: "Qwen3-TTS 1.7B CustomVoice",
  },
  cloning: {
    name: "Cloning",
    use: "Speaks in a voice from a short recording.",
    source: "Qwen3-TTS 1.7B Base",
  },
  "cloning-small": {
    name: "Cloning, smaller",
    use: "The same with a smaller, faster model.",
    source: "Qwen3-TTS 0.6B Base",
  },
  description: {
    name: "Voice from a description",
    use: "Makes a new voice from your words. Also needs a Cloning model.",
    source: "Qwen3-TTS 1.7B VoiceDesign",
  },
  languages: {
    name: "Cloning, more languages",
    use: "For languages the other models do not speak, such as Arabic or Polish.",
    source: "Chatterbox Multilingual",
  },
  turbo: {
    name: "Turbo",
    use: "One ready-made English voice. Needs the least graphics memory of the large models.",
    source: "Chatterbox Turbo",
  },
};

/** Models with ready-made voices, in the order they are listed. */
export const GROUPS: { model: ModelId; title: string }[] = [
  { model: "expressive", title: "Expressive: follow directions, 10 languages" },
  { model: "small", title: "Small: adjustable speed, English" },
  { model: "turbo", title: "Turbo: English" },
];

const names = new Intl.DisplayNames("en", { type: "language" });

/** Codes with their English names, in alphabetical order. */
export const languages = (codes: string[]) =>
  codes
    .map((code) => ({ code, name: names.of(code) ?? code }))
    .sort((a, b) => a.name.localeCompare(b.name));

/** The longest text that can be spoken at once. Also checked by the app. */
export const MAX_CHARS = 500_000;
