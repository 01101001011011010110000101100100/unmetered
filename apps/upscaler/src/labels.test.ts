import { expect, test } from "vitest";
import type { Queue, Studio } from "./api";
import { addedText, duration, guess, spoken, usesGpu } from "./labels";

test("durations are short and never zero", () => {
  expect(duration(0.2)).toBe("1 s");
  expect(duration(54)).toBe("54 s");
  expect(duration(58)).toBe("1 min");
  expect(duration(3599)).toBe("1 h");
  expect(duration(4800)).toBe("1 h 20 min");
});

test("adding files says what was left out", () => {
  const all = { images: 1, others: 0, known: 0, full: false };
  expect(addedText(all)).toBe("Added 1 image.");
  expect(addedText({ images: 0, others: 2, known: 1, full: true })).toBe(
    "No new images were added. 1 image was already in the queue. 2 other files were left out. The queue is full: it holds 5000 images.",
  );
});

test("a screen reader hears what changed, but not every image", () => {
  const nothing = {
    image: null,
    work: null,
    result: null,
    failure: null,
    opening: false,
  } as Studio;
  const queue = { waiting: 0, done: 0, failed: 0 } as Queue;
  const image = { name: "a.png", width: 20, height: 10 } as Studio["image"];
  expect(spoken(nothing, queue)).toBe("");
  expect(spoken({ ...nothing, image }, queue)).toBe("a.png, 20 × 10, is open.");
  const result = { width: 80, height: 40 } as Studio["result"];
  expect(spoken({ ...nothing, image, result }, queue)).toBe(
    "Done. The image is now 80 × 40.",
  );
  expect(spoken(nothing, { ...queue, waiting: 1 })).toBe(
    "1 image in the list.",
  );
  const working = { ...queue, running: true, waiting: 3 };
  expect(spoken(nothing, { ...working, done: 1 })).toBe(
    spoken(nothing, { ...working, done: 2 }),
  );
  expect(spoken(nothing, { ...queue, done: 4, failed: 1 })).toBe(
    "4 of 5 done, 1 failed.",
  );
});

test("the guess depends on the size and on what does the work", () => {
  const model = {
    id: "photo" as const,
    included: false,
    bytes: 1,
    installed: true,
    partialBytes: 0,
    gpuSeconds: 12,
    cpuSeconds: 390,
  };
  const image = { width: 2000, height: 1000 };
  expect(guess(model, image, true)).toBe(27);
  expect(guess(model, image, false)).toBe(783);
});

test("without Vulkan or a graphics card the processor does the work", () => {
  const pc = { cpu: "", threads: 4, memoryBytes: 0, vulkan: true };
  const gpus = [{ name: "GPU", dedicatedBytes: 0 }];
  expect(usesGpu(true, { ...pc, gpus })).toBe(true);
  expect(usesGpu(false, { ...pc, gpus })).toBe(false);
  expect(usesGpu(true, { ...pc, gpus: [] })).toBe(false);
  expect(usesGpu(true, { ...pc, gpus, vulkan: false })).toBe(false);
});
