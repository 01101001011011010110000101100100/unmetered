/** Sample data for the design preview. Models, sizes and voice names are real. */
export type ModelId =
  | "kokoro"
  | "custom"
  | "clone"
  | "clone-small"
  | "describe"
  | "languages";

export interface Model {
  id: ModelId;
  name: string;
  source: string;
  use: string;
  can: string[];
  gigabytes: number;
}

export const MODELS: Model[] = [
  {
    id: "kokoro",
    name: "Small",
    source: "Kokoro 82M",
    use: "Ready-made voices. Made for PCs without a graphics card.",
    can: ["Ready-made voices", "Speed"],
    gigabytes: 0.19,
  },
  {
    id: "custom",
    name: "Expressive",
    source: "Qwen3-TTS 1.7B CustomVoice",
    use: "Nine voices that follow directions such as “calm” or “whispering”.",
    can: ["Ready-made voices", "Directions", "10 languages"],
    gigabytes: 2.8,
  },
  {
    id: "clone",
    name: "Cloning",
    source: "Qwen3-TTS 1.7B Base",
    use: "Speaks in a voice from a short recording.",
    can: ["Clone a voice", "10 languages"],
    gigabytes: 2.7,
  },
  {
    id: "clone-small",
    name: "Cloning, smaller",
    source: "Qwen3-TTS 0.6B Base",
    use: "The same with a smaller model.",
    can: ["Clone a voice", "10 languages"],
    gigabytes: 2,
  },
  {
    id: "describe",
    name: "Voice from a description",
    source: "Qwen3-TTS 1.7B VoiceDesign",
    use: "Makes a new voice from your words. Also needs a Cloning model.",
    can: ["Describe a voice", "10 languages"],
    gigabytes: 2.8,
  },
  {
    id: "languages",
    name: "Cloning, more languages",
    source: "Chatterbox Multilingual",
    use: "For languages the other models do not speak, such as Arabic or Polish.",
    can: ["Clone a voice", "Emotion", "21 languages"],
    gigabytes: 2.1,
  },
];

export interface Voice {
  id: string;
  name: string;
  about: string;
  model: ModelId;
}

const kokoro = (about: string, names: string) =>
  names.split(" ").map(
    (name): Voice => ({
      id: `kokoro-${about}-${name}`,
      name,
      about,
      model: "kokoro",
    }),
  );
const custom = (name: string, about: string): Voice => ({
  id: `custom-${name}`,
  name,
  about,
  model: "custom",
});

export const VOICES: Voice[] = [
  custom("Ryan", "English, male, dynamic"),
  custom("Aiden", "American, male, sunny and clear"),
  custom("Vivian", "Chinese, female, bright"),
  custom("Serena", "Chinese, female, warm and gentle"),
  custom("Uncle Fu", "Chinese, male, low and mellow"),
  custom("Dylan", "Chinese (Beijing), male, youthful"),
  custom("Eric", "Chinese (Sichuan), male, lively"),
  custom("Ono Anna", "Japanese, female, playful"),
  custom("Sohee", "Korean, female, warm"),
  ...kokoro(
    "American, female",
    "Heart Bella Nicole Aoede Kore Sarah Nova Sky Alloy Jessica River",
  ),
  ...kokoro(
    "American, male",
    "Michael Fenrir Puck Echo Eric Liam Onyx Santa Adam",
  ),
  ...kokoro("British, female", "Emma Isabella Alice Lily"),
  ...kokoro("British, male", "George Fable Lewis Daniel"),
];

export const MY_VOICES: Voice[] = [
  {
    id: "mine-1",
    name: "My voice",
    about: "Cloned from a 12 second recording",
    model: "clone",
  },
  {
    id: "mine-2",
    name: "Old storyteller",
    about: "“A warm, gravelly older man who takes his time”",
    model: "clone",
  },
];

export const LANGUAGES = [
  "Chinese",
  "English",
  "French",
  "German",
  "Italian",
  "Japanese",
  "Korean",
  "Portuguese",
  "Russian",
  "Spanish",
];

export const modelOf = (id: ModelId) =>
  MODELS.find((m) => m.id === id) as Model;

export const size = (gigabytes: number) =>
  gigabytes < 1
    ? `${Math.round(gigabytes * 1000)} MB`
    : `${gigabytes.toFixed(1)} GB`;
