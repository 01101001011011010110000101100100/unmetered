import type { PcHardware } from "@unmetered/ui/model-card";
import type { Added, Model, ModelId, Queue, Studio } from "./api";

export const MODELS: Record<
  ModelId,
  { name: string; use: string; source: string }
> = {
  fast: {
    name: "Fast",
    use: "Any kind of image, on any PC. Smooths fine texture a little.",
    source: "Real-ESRGAN general x4v3",
  },
  photo: {
    name: "Photo",
    use: "Photos, with more texture. Best with a graphics card.",
    source: "Real-ESRGAN x4plus",
  },
  drawing: {
    name: "Drawing",
    use: "Drawings, comics and anime with clean lines.",
    source: "Real-ESRGAN x4plus anime 6B",
  },
};

/** Whether the app will try the graphics card first. */
export const usesGpu = (gpu: boolean, hardware?: PcHardware) =>
  gpu && (!hardware || (hardware.vulkan && hardware.gpus.length > 0));

/** Starting the engine and loading a model, in seconds. */
const START = 3;

/** A rough guess from one PC, in seconds. */
export const guess = (
  { gpuSeconds, cpuSeconds }: Model,
  { width, height }: { width: number; height: number },
  gpu: boolean,
) => START + ((gpu ? gpuSeconds : cpuSeconds) * width * height) / 1e6;

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** What a screen reader says when something changes on the Enlarge page. */
export function spoken(
  { image, work, result, failure, opening }: Studio,
  { running, waiting, done, failed, current, failure: stopped }: Queue,
): string {
  const total = waiting + done + failed + (current ? 1 : 0);
  // Every single image would be too much.
  if (running) return "Enlarging the images.";
  if (stopped) return ""; // shown as an alert
  if (total > 0)
    return done + failed === 0
      ? `${count(total, "image", "images")} in the list.`
      : `${done} of ${total} done${failed ? `, ${failed} failed` : ""}.`;
  if (!image || opening || failure) return "";
  if (work) return "Enlarging the image.";
  return result
    ? `Done. The image is now ${pixels(result)}.`
    : `${image.name}, ${pixels(image)}, is open.`;
}

/** What was added, and what was not. */
export function addedText({ images, others, known, full }: Added): string {
  const parts = [
    images
      ? `Added ${count(images, "image", "images")}.`
      : "No new images were added.",
  ];
  if (known)
    parts.push(
      `${count(known, "image was", "images were")} already in the queue.`,
    );
  if (others)
    parts.push(
      `${count(others, "other file was", "other files were")} left out.`,
    );
  if (full) parts.push("The queue is full: it holds 5000 images.");
  return parts.join(" ");
}

/** Such as "20 s", "5 min" or "1 h 20 min". */
export function duration(seconds: number): string {
  if (seconds < 55) return `${Math.max(1, Math.round(seconds))} s`;
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ""}`;
}

export const pixels = ({ width, height }: { width: number; height: number }) =>
  `${width} × ${height}`;
