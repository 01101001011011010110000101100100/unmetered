import { expect, test } from "@playwright/test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { dataDir, launch } from "./harness";

// A test tone replaces the microphone, so nobody in the room is recorded. The
// stand-in engine answers every WAV file with "Recorded words.".
const ENGINE = path.resolve(
  import.meta.dirname,
  "../../../target/debug/examples/fake_engine.exe",
);
const SHOTS = path.resolve(import.meta.dirname, ".results/screens");

let data: ReturnType<typeof dataDir>;
let running: Awaited<ReturnType<typeof launch>> | undefined;
const recordings = () => path.join(data.dir, "recordings");
const saved = () => path.join(data.dir, "export.wav");

test.beforeEach(() => {
  data = dataDir();
  mkdirSync(path.join(data.dir, "models"), { recursive: true });
  writeFileSync(path.join(data.dir, "models", "ggml-base.bin"), "model");
});
test.afterEach(async () => {
  await running?.close();
  running = undefined;
  await data.remove();
});

async function open(microphone = "tone") {
  running = await launch(data.dir, {
    UNMETERED_TEST_MODEL: "http://127.0.0.1:9/ 5 unused",
    UNMETERED_TEST_ENGINE: ENGINE,
    UNMETERED_TEST_MIC: microphone,
    UNMETERED_TEST_SAVE: saved(),
  });
  return running.page;
}

test("a recording is transcribed, saved as sound and deleted", async () => {
  const page = await open();
  await page.getByRole("button", { name: "Record", exact: true }).click();
  const bar = page.getByRole("region", { name: "Recording", exact: true });
  const stop = bar.getByRole("button", { name: "Stop and transcribe" });
  await expect(stop).toBeFocused();
  await expect(bar.getByText("Test microphone")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Record", exact: true }),
  ).toHaveCount(0);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.screenshot({ path: `${SHOTS}/recording-${colorScheme}.png` });
  }
  // It stays visible on every page.
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(bar.getByText("Recording 0:01")).toBeVisible();
  await stop.click();

  const row = page.getByRole("listitem").filter({ hasText: "Recording 20" });
  await expect(bar).toHaveCount(0);
  await row.getByRole("button", { name: /^Recording/ }).click();
  await expect(page.getByText("Recorded words.")).toBeVisible();

  const player = page.getByRole("region", { name: "Player" });
  const sound = page.locator("audio");
  await sound.evaluate((audio: HTMLAudioElement) => (audio.muted = true));
  await expect(player.getByText(/0:00 \/ 0:0[1-9]/)).toBeVisible();
  await page.getByRole("button", { name: "Play from 0:00" }).click();
  await expect(player.getByRole("button", { name: "Pause" })).toBeVisible();
  await expect(page.locator("li[aria-current]")).toContainText("Recorded");
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.screenshot({ path: `${SHOTS}/player-${colorScheme}.png` });
  }
  // It plays to the end and stops there.
  await expect(player.getByRole("button", { name: "Play" })).toBeVisible();
  const left = (audio: HTMLAudioElement) => audio.duration - audio.currentTime;
  expect(await sound.evaluate(left)).toBe(0);
  await player.getByRole("slider", { name: "Position" }).press("ArrowLeft");
  expect(await sound.evaluate(left)).toBeGreaterThan(0);

  await page.getByRole("button", { name: "Save as" }).click();
  await page.getByRole("menuitem", { name: "Sound (WAV)" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  const [file] = readdirSync(recordings());
  expect(readFileSync(saved())).toEqual(
    readFileSync(path.join(recordings(), file ?? "")),
  );

  await page.getByRole("button", { name: "All files" }).click();
  await row.getByRole("button", { name: "Delete" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(row).toHaveCount(0);
  expect(readdirSync(recordings())).toEqual([]);
});

test("a recording survives a crash", async () => {
  const page = await open();
  await page.getByRole("button", { name: "Record", exact: true }).click();
  await expect(page.getByText("Recording 0:01")).toBeVisible();
  await running?.close(); // ends the process without warning

  const again = await open();
  const row = again.getByRole("listitem").filter({ hasText: "Recording 20" });
  await expect(row.getByText("Not transcribed yet.")).toBeVisible();
  await row.getByRole("button", { name: "Transcribe" }).click();
  await row.getByRole("button", { name: /^Recording/ }).click();
  await expect(again.getByText("Recorded words.")).toBeVisible();
});

test("a blocked microphone is explained", async () => {
  const page = await open("denied");
  await page.getByRole("button", { name: "Record", exact: true }).click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Privacy & security");
  await alert.getByRole("button", { name: "Dismiss" }).click();
  await expect(alert).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Record", exact: true }),
  ).toBeVisible();
  expect(existsSync(recordings())).toBe(false);
});
