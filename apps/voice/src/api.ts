/** Typed access to the Rust commands. The only file that talks to Tauri. */
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import type { ThemeValue } from "@unmetered/ui";
import type {
  ModelDownload,
  ModelFiles,
  PcHardware,
} from "@unmetered/ui/model-card";

export interface AppInfo {
  version: string;
  /** Unreadable settings were set aside during this start. */
  settingsReset: boolean;
}

export interface Settings {
  theme: ThemeValue;
  /** Use the graphics card where possible. */
  gpu: boolean;
  /** The last choices on the Speak page. */
  voice: string;
  speed: number;
  model: ModelId;
  language: string | null;
}

export type ModelId =
  | "small"
  | "expressive"
  | "cloning"
  | "cloning-small"
  | "description"
  | "languages"
  | "turbo";

export interface Hardware extends PcHardware {
  /** The models that this PC runs faster than listening. */
  suitable: ModelId[];
}

export interface Model extends ModelFiles {
  id: ModelId;
  /** Seconds of speech per second of work. */
  gpuSpeed: number;
  /** `null` when it was not measured. */
  cpuSpeed: number | null;
  /** Memory needed on the graphics card. */
  gpuBytes: number;
  /** Codes to choose from. Empty for models that speak only English. */
  languages: string[];
}

export interface Models {
  models: Model[];
  freeBytes: number | null;
  download: ({ item: ModelId } & ModelDownload) | null;
  failure: { item: ModelId; message: string } | null;
}

export interface Voice {
  id: string;
  name: string;
  about: string;
  /** The models that can speak in it, best first. */
  models: ModelId[];
  origin: "ready" | "cloned" | "described";
}

/** How to say something. Each model uses only what it understands. */
export interface Choice {
  voice: string;
  model: ModelId;
  speed: number;
  /** In words, such as "whispering". */
  directions: string;
  /** `null` lets the model decide. */
  language: string | null;
  /** From 0 to 1. */
  emotion: number;
}

/** The model that takes up memory at the moment. */
export interface Loaded {
  model: ModelId;
  /** `null` means the processor. */
  gpu: string | null;
  /** "ready" means that it is kept for the next speech. */
  phase: "loading" | "working" | "ready";
}

/** A sample for a new voice that is not saved yet. */
export interface Sample {
  id: number;
  durationMs: number;
}

export interface Recording {
  microphone: string;
  elapsedMs: number;
  /** Loudness since the last request, from 0 to 1. */
  level: number;
  /** False while there has been nothing but silence. */
  heard: boolean;
}

export interface RecordingStatus {
  recording: Recording | null;
}

export interface Speech extends Choice {
  /** Also the time it was made, in milliseconds since 1970. */
  id: number;
  /** The start of the text. */
  excerpt: string;
  /** Kept for when the voice is deleted. */
  voiceName: string;
  /** Some of a stopped one is made, and the rest can follow. */
  status: "running" | "stopped" | "done" | "failed";
  /** From 0 to 1. `null` until the voice is loaded. */
  progress: number | null;
  /** A guess, once there is enough to go by. */
  remainingMs: number | null;
  /** What was made so far. */
  durationMs: number;
  /** How many parts it has. None in results of earlier versions. */
  pieces: number;
  gpu: string | null;
  /** The graphics card failed, so the processor took over. */
  fellBack: boolean;
  /** Parts of the text could not be read aloud. */
  skipped: boolean;
  message: string | null;
}

/** One or a few sentences of a speech. */
export interface Piece {
  text: string;
  startMs: number;
  /** `null` until it was made. */
  endMs: number | null;
}

export type Format = "mp3" | "wav";

export const getSettings = () => invoke<Settings>("get_settings");
export const getAppInfo = () => invoke<AppInfo>("app_info");
export const setTheme = (theme: ThemeValue) =>
  invoke<Settings>("set_theme", { theme });
export const setGpu = (gpu: boolean) => invoke<Settings>("set_gpu", { gpu });
export const openLogs = () => invoke<void>("open_logs");
export const getHardware = () => invoke<Hardware>("get_hardware");
export const getModels = () => invoke<Models>("get_models");
/** Starts in the background. Follow it with `getModels`. */
export const downloadModel = (id: ModelId) =>
  invoke<Models>("download_model", { id });
export const cancelDownload = () => invoke<Models>("cancel_download");
export const deleteModel = (id: ModelId) =>
  invoke<Models>("delete_model", { id });

export const getVoices = () => invoke<Voice[]>("get_voices");
/** Prepares the sound "sample-" and the id. Slow only the first time. */
export const makeSample = (voice: string) =>
  invoke<void>("make_sample", { voice });
/** Newest first. */
export const getSpeeches = () => invoke<Speech[]>("get_speeches");
/** Starts in the background. Follow it with `getSpeeches`. */
export const speak = (text: string, choice: Choice) =>
  invoke<Speech[]>("speak", { text, choice });
/** Keeps what was made. Without anything, the speech disappears. */
export const stopSpeech = (id: number) =>
  invoke<Speech[]>("stop_speech", { id });
/** Makes the rest in the background. */
export const resumeSpeech = (id: number) =>
  invoke<Speech[]>("resume_speech", { id });
export const getPieces = (id: number) => invoke<Piece[]>("get_pieces", { id });
/** Takes some seconds. The player must not use the sound meanwhile. */
export const redoPiece = (id: number, piece: number, text: string) =>
  invoke<Piece[]>("redo_piece", { id, piece, text });
export const speechText = (id: number) => invoke<string>("speech_text", { id });
/** Opens the system's dialog. False when it was closed. */
export const saveSpeech = (id: number, format: Format) =>
  invoke<boolean>("save_speech", { id, format });
/** Also stops one that is still being made. */
export const deleteSpeech = (id: number) =>
  invoke<Speech[]>("delete_speech", { id });
export const getLoaded = () => invoke<Loaded | null>("get_loaded");
/** Frees the memory, unless the model is speaking. */
export const unloadModel = () => invoke<Loaded | null>("unload_model");
/** Uses the microphone until `stopSample`, or for half a minute. */
export const startSample = () => invoke<RecordingStatus>("start_sample");
export const getSample = () => invoke<RecordingStatus>("get_sample");
export const stopSample = () => invoke<Sample>("stop_sample");
/** One channel with 24,000 samples per second. */
export const addSample = (sound: Int16Array<ArrayBuffer>) =>
  invoke<Sample>("add_sample", new Uint8Array(sound.buffer));
/** Takes some seconds. Different each time. */
export const describeVoice = (description: string) =>
  invoke<Sample>("describe_voice", { description });
/** Stops `describeVoice` and `redoPiece`. */
export const cancelMaking = () => invoke<void>("cancel_making");
/** Keeps a sample. The sound "draft-" and its id is gone after that. */
export const saveVoice = (
  draft: number,
  name: string,
  said: string,
  allowed: boolean,
) => invoke<Voice>("save_voice", { draft, name, said, allowed });
/** Deletes what was not saved and stops what is being made. */
export const dropSamples = () => invoke<void>("drop_samples");
export const deleteVoice = (id: string) => invoke<void>("delete_voice", { id });
/** For an `audio` element. The app looks up the file, so no path is needed. */
export const soundUrl = (name: string) => convertFileSrc(name, "sound");

/** Commands reject with a plain message written for the user. */
export const errorText = (e: unknown) =>
  typeof e === "string" ? e : "Something went wrong. Try again.";
