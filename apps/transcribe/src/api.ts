/** Typed access to the Rust commands. The only file that talks to Tauri. */
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { ThemeValue } from "@unmetered/ui";

export interface AppInfo {
  version: string;
  /** Unreadable settings were set aside during this start. */
  settingsReset: boolean;
  /** Why dictation could not be turned on at the start. */
  dictationProblem: string | null;
}

export type Tier = "fast" | "balanced" | "accurate";
/** What can be downloaded. "speakers" tells speakers apart. */
export type Item = Tier | "speakers";

/** How new files are transcribed. */
export interface Options {
  /** `null` until the user chooses a model. */
  tier: Tier | null;
  /** A Whisper language code. `null` detects the language. */
  language: string | null;
  /** Use the graphics card where possible. */
  gpu: boolean;
}

/** Dictating into other programs. */
export interface DictationOptions {
  dictation: boolean;
  /** Such as "Ctrl+Alt+KeyD". */
  shortcut: string;
  /** Listen only while the shortcut is held. */
  hold: boolean;
  /** Show the words on the bar while the user speaks. */
  live_words: boolean;
}

export interface Settings extends Options, DictationOptions {
  theme: ThemeValue;
  /** `null` follows Windows. */
  microphone: string | null;
}

export interface Microphone {
  id: string;
  name: string;
}

/** What the dictation bar shows. */
export type DictationView = {
  /** The program that gets the text. */
  program: string | null;
  /** Escape cancels. */
  escape: boolean;
} & (
  | { phase: "hidden" }
  | { phase: "writing"; words: string }
  /** Holds the first words of the text. */
  | { phase: "copied"; start: string }
  | {
      phase: "listening";
      elapsedMs: number;
      level: number;
      silent: boolean;
      /** The latest words, which can still change. */
      words: string;
    }
  /** Not `sure` when the program did not say whether it has a text field. */
  | { phase: "inserted"; words: number; sure: boolean }
  | { phase: "problem"; message: string }
);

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
  /** The app knows where the sound is, though it may have been moved. */
  sound: boolean;
  /** Names. Segments refer to them by their place. Empty without labels. */
  speakers: string[];
  /** Speakers are being told apart, or will be once another file is done. */
  labelling: { running: boolean; positionMs: number } | null;
  /** Why speakers could not be told apart. */
  speakersMessage: string | null;
}

/** A row whose name or text contains what was searched for. */
export interface Match {
  id: number;
  excerpt: string;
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
  /** The place in `Job.speakers`. */
  speaker?: number;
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
  speakers: { bytes: number; installed: boolean; partialBytes: number };
  freeBytes: number | null;
  download: { item: Item; receivedBytes: number; cancelling: boolean } | null;
  failure: { item: Item; message: string } | null;
}

export const getSettings = () => invoke<Settings>("get_settings");
export const getAppInfo = () => invoke<AppInfo>("app_info");
export const setTheme = (theme: ThemeValue) =>
  invoke<Settings>("set_theme", { theme });
export const openLogs = () => invoke<void>("open_logs");

/** Opens a text that is installed with the app. */
export const openDocument = (document: "privacy" | "licences") =>
  invoke<void>("open_document", { document });

export const getHardware = () => invoke<Hardware>("get_hardware");
export const getModels = () => invoke<Models>("get_models");
/** Starts in the background. Follow it with `getModels`. */
export const downloadModel = (item: Item) =>
  invoke<Models>("download_model", { item });
export const cancelDownload = () => invoke<Models>("cancel_download");
export const deleteModel = (item: Item) =>
  invoke<Models>("delete_model", { item });

export const setOptions = ({ tier, language, gpu }: Options) =>
  invoke<Settings>("set_options", { tier, language, gpu });
export const getMicrophones = () => invoke<Microphone[]>("get_microphones");
export const setMicrophone = (id: string | null) =>
  invoke<Settings>("set_microphone", { id });
/** Rejects when another program already uses the shortcut. */
export const setDictation = ({
  dictation,
  shortcut,
  hold,
  live_words,
}: DictationOptions) =>
  invoke<Settings>("set_dictation", {
    enabled: dictation,
    shortcut,
    hold,
    liveWords: live_words,
  });
export const onDictation = (handler: (view: DictationView) => void) =>
  listen<DictationView>("dictation", (event) => handler(event.payload));
export const closeOverlay = () => invoke<void>("close_overlay");
export const getJobs = () => invoke<Jobs>("get_jobs");
/** Looks in names and texts. */
export const searchJobs = (words: string) =>
  invoke<Match[]>("search_jobs", { words });
/** For an `audio` element. The app looks up the file, so no path is needed. */
export const soundUrl = (id: number) => convertFileSrc(String(id), "sound");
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
/** Starts in the background. Follow it with `getJobs`, end it with
 * `cancelJob`. `people` is how many speak, if known. */
export const labelSpeakers = (id: number, people: number | null) =>
  invoke<Jobs>("label_speakers", { id, people });
export const renameSpeaker = (id: number, speaker: number, name: string) =>
  invoke<Jobs>("rename_speaker", { id, speaker, name });
/** Who said the sections from `first` to `last`. `null` is someone new. */
export const setSpeaker = (
  id: number,
  first: number,
  last: number,
  speaker: number | null,
) => invoke<Jobs>("set_speaker", { id, first, last, speaker });
export const clearSpeakers = (id: number) =>
  invoke<Jobs>("clear_speakers", { id });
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
