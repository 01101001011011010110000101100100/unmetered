/** Typed access to the Rust commands. The only file that talks to Tauri. */
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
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

export type ModelId = "fast" | "photo" | "drawing";
export type Scale = 2 | 4;

export interface Settings {
  theme: ThemeValue;
  /** Use the graphics card where possible. */
  gpu: boolean;
  /** The last choices on the Enlarge page. */
  model: ModelId;
  scale: Scale;
}

export interface Model extends ModelFiles {
  id: ModelId;
  /** Part of the app, so it cannot be deleted. */
  included: boolean;
  /** Seconds for one million pixels of the original. */
  gpuSeconds: number;
  cpuSeconds: number;
}

export interface Models {
  models: Model[];
  freeBytes: number | null;
  download: ({ item: ModelId } & ModelDownload) | null;
  failure: { item: ModelId; message: string } | null;
}

export interface Image {
  /** Different for every opened image. */
  id: number;
  name: string;
  width: number;
  height: number;
  transparent: boolean;
}

export interface Work {
  model: ModelId;
  scale: Scale;
  /** From 0 to 1. `null` until the model is loaded. */
  progress: number | null;
  secondsLeft: number | null;
  /** `null` means the processor. */
  gpu: string | null;
  /** The graphics card was tried and did not work. */
  gpuFailed: boolean;
}

export interface Result {
  /** Different for every result. */
  id: number;
  model: ModelId;
  scale: Scale;
  width: number;
  height: number;
  /** How many pixels became one in the small copy. */
  fitFactor: number;
  seconds: number;
  saved: boolean;
}

export interface Studio {
  opening: boolean;
  image: Image | null;
  work: Work | null;
  result: Result | null;
  failure: string | null;
}

export type Format = "png" | "jpeg";

export interface QueueRow {
  id: number;
  name: string;
  /** To tell images with the same name apart. */
  folder: string;
  status: "waiting" | "running" | "done" | "failed";
  message: string | null;
}

export interface Queue {
  /** Changes whenever a row does. */
  revision: number;
  running: boolean;
  waiting: number;
  done: number;
  failed: number;
  current:
    | ({ id: number; name: string } & Pick<
        Work,
        "progress" | "secondsLeft" | "gpu" | "gpuFailed"
      >)
    | null;
  /** For everything that still waits. */
  secondsLeft: number | null;
  /** Why it stopped by itself. */
  failure: string | null;
  model: ModelId;
  scale: Scale;
  format: Format;
  /** The chosen folder. `null` means next to each original. */
  output: string | null;
}

/** What became of added files. */
export interface Added {
  images: number;
  others: number;
  known: number;
  full: boolean;
}

export const getAppInfo = () => invoke<AppInfo>("app_info");
export const getSettings = () => invoke<Settings>("get_settings");
export const setTheme = (theme: ThemeValue) =>
  invoke<Settings>("set_theme", { theme });
export const setGpu = (gpu: boolean) => invoke<Settings>("set_gpu", { gpu });
export const openLogs = () => invoke<void>("open_logs");
export const getHardware = () => invoke<PcHardware>("get_hardware");

export const getModels = () => invoke<Models>("get_models");
export const downloadModel = (id: ModelId) =>
  invoke<Models>("download_model", { id });
export const cancelDownload = () => invoke<Models>("cancel_download");
export const deleteModel = (id: ModelId) =>
  invoke<Models>("delete_model", { id });

export const getStudio = () => invoke<Studio>("get_studio");
export const enlarge = (model: ModelId, scale: Scale) =>
  invoke<Studio>("enlarge", { model, scale });
export const stop = () => invoke<void>("stop");
/** False when the dialog is closed. */
export const save = (format: Format) => invoke<boolean>("save", { format });

export const getQueue = () => invoke<Queue>("get_queue");
export const getQueueRows = () => invoke<QueueRow[]>("get_queue_rows");
/**
 * Ask for files. A single image is opened, if there is no list yet. Then the
 * answer is `null`, as when the dialog is closed.
 */
export const addImages = () => invoke<Added | null>("add_images");
export const addFolder = () => invoke<Added | null>("add_folder");
export const setQueue = (plan: Pick<Queue, "model" | "scale" | "format">) =>
  invoke<Queue>("set_queue", plan);
export const chooseOutput = () => invoke<Queue>("choose_output");
export const resetOutput = () => invoke<Queue>("reset_output");
export const startQueue = () => invoke<Queue>("start_queue");
export const pauseQueue = () => invoke<void>("pause_queue");
export const retryQueue = () => invoke<Queue>("retry_queue");
export const removeFromQueue = (id: number) =>
  invoke<Queue>("remove_from_queue", { id });
export const clearQueue = (all: boolean) =>
  invoke<Queue>("clear_queue", { all });
export const openResult = (id: number) => invoke<void>("open_result", { id });
export const openOutput = () => invoke<void>("open_output");

/** The address of a picture: "before" of an image, or a part of a result. */
export const viewUrl = (id: number, name: string) =>
  `${convertFileSrc("", "view")}${id}/${name}`;

export interface Dropped {
  error: string | null;
  /** They went to the queue. Otherwise the image was opened. */
  added: Added | null;
}

/**
 * Files dragged onto the window. The app opens them itself, or adds them to the
 * queue. `onDropped` gets what became of them.
 */
export function listenToDrops(
  onOver: (over: boolean) => void,
  onDropped: (result: Dropped) => void,
): () => void {
  const listeners = [
    listen("tauri://drag-enter", () => onOver(true)),
    listen("tauri://drag-leave", () => onOver(false)),
    listen("tauri://drag-drop", () => onOver(false)),
    listen<Dropped>("dropped", ({ payload }) => onDropped(payload)),
  ];
  return () => {
    for (const listener of listeners) void listener.then((end) => end());
  };
}

/** Commands fail with a text for the user. */
export const errorText = (error: unknown) =>
  typeof error === "string"
    ? error
    : "Something went wrong. Close the app and open it again.";
