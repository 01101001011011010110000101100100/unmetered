/** Typed access to the Rust commands. The only file that talks to Tauri. */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { ThemeValue } from "@unmetered/ui";

export interface AppInfo {
  version: string;
  /** Unreadable settings were set aside during this start. */
  settingsReset: boolean;
}

export type Tier = "fast" | "balanced" | "accurate";

/** How new files are transcribed. */
export interface Options {
  /** `null` until the user chooses a model. */
  tier: Tier | null;
  /** A Whisper language code. `null` detects the language. */
  language: string | null;
  /** Use the graphics card where possible. */
  gpu: boolean;
}

export interface Settings extends Options {
  theme: ThemeValue;
}

export interface Job {
  id: number;
  name: string;
  /** Recorded here, so its sound is kept with it. */
  recorded: boolean;
  status: "queued" | "running" | "done" | "failed" | "cancelled";
  tier: Tier;
  /** The chosen language, or the detected one once it is known. */
  language: string | null;
  positionMs: number;
  durationMs: number | null;
  /** The graphics card that was used. `null` means the processor. */
  gpu: string | null;
  /** The graphics card failed, so the processor took over. */
  fellBack: boolean;
  message: string | null;
}

export interface Jobs {
  /** Newest first. */
  jobs: Job[];
  /** The model new files will use. `null` when none is installed. */
  tier: Tier | null;
}

export interface Segment {
  startMs: number;
  endMs: number;
  text: string;
}

export interface RecordingStatus {
  recording: {
    microphone: string;
    elapsedMs: number;
    /** Loudness from 0 to 1. */
    level: number;
    /** False while there has been nothing but silence. */
    heard: boolean;
  } | null;
  /** Why the last recording ended by itself. */
  notice: string | null;
}

export type Format = "txt" | "srt" | "vtt";

/** Files dragged from outside the app. */
export type Dragged =
  | { kind: "over" | "left" | "added" }
  | { kind: "refused"; message: string };

export interface Hardware {
  /** Empty when Windows does not report it. */
  cpu: string;
  threads: number;
  /** 0 when unknown. */
  memoryBytes: number;
  gpus: { name: string; dedicatedBytes: number }[];
  vulkan: boolean;
  recommended: Tier;
}

export interface Model {
  tier: Tier;
  bytes: number;
  memoryBytes: number;
  /** Wrong words per 100. */
  wordErrors: number;
  /** Minutes of audio per minute of work. */
  cpuSpeed: number;
  gpuSpeed: number;
  installed: boolean;
  /** Left over from an interrupted download. */
  partialBytes: number;
}

export interface Models {
  models: Model[];
  freeBytes: number | null;
  download: { tier: Tier; receivedBytes: number; cancelling: boolean } | null;
  failure: { tier: Tier; message: string } | null;
}

export const getSettings = () => invoke<Settings>("get_settings");
export const getAppInfo = () => invoke<AppInfo>("app_info");
export const setTheme = (theme: ThemeValue) =>
  invoke<Settings>("set_theme", { theme });
export const openLogs = () => invoke<void>("open_logs");

export const getHardware = () => invoke<Hardware>("get_hardware");
export const getModels = () => invoke<Models>("get_models");
/** Starts in the background. Follow it with `getModels`. */
export const downloadModel = (tier: Tier) =>
  invoke<Models>("download_model", { tier });
export const cancelDownload = () => invoke<Models>("cancel_download");
export const deleteModel = (tier: Tier) =>
  invoke<Models>("delete_model", { tier });

export const setOptions = ({ tier, language, gpu }: Options) =>
  invoke<Settings>("set_options", { tier, language, gpu });
export const getJobs = () => invoke<Jobs>("get_jobs");
/** Opens the system's file dialog. */
export const pickFiles = () => invoke<Jobs>("pick_files");
export const cancelJob = (id: number) => invoke<Jobs>("cancel_job", { id });
export const retryJob = (id: number) => invoke<Jobs>("retry_job", { id });
/** Also deletes the transcript and the sound of a recording. */
export const removeJob = (id: number) => invoke<Jobs>("remove_job", { id });
export const getTranscript = (id: number) =>
  invoke<Segment[]>("get_transcript", { id });
export const editSegment = (id: number, index: number, text: string) =>
  invoke<void>("edit_segment", { id, index, text });
export const getTranscriptText = (id: number) =>
  invoke<string>("transcript_text", { id });
/** Asks where to save. Resolves to false when the dialog is closed. */
export const exportTranscript = (id: number, format: Format) =>
  invoke<boolean>("export_transcript", { id, format });
/** Saves a copy of the sound. Resolves to false when the dialog is closed. */
export const exportRecording = (id: number) =>
  invoke<boolean>("export_recording", { id });
export const startRecording = () => invoke<RecordingStatus>("start_recording");
/** Resolves once the recording is in the list. */
export const stopRecording = () => invoke<Jobs>("stop_recording");
export const getRecording = () => invoke<RecordingStatus>("get_recording");
export const onFilesDragged = (handler: (dragged: Dragged) => void) =>
  listen<Dragged>("files", (event) => handler(event.payload));

/** Commands reject with a plain message written for the user. */
export const errorText = (e: unknown) =>
  typeof e === "string" ? e : "Something went wrong. Try again.";
