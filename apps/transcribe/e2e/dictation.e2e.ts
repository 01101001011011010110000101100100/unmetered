import { expect, test, type Page } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { dataDir, launch, start } from "./harness";

// Nothing here listens to a real microphone, presses real keys, types into
// other programs, touches the clipboard or opens a browser.
const ENGINE = path.resolve(
  import.meta.dirname,
  "../../../target/debug/examples/fake_engine.exe",
);
const SHOTS = path.resolve(import.meta.dirname, ".results/screens");
// Unlikely to be taken by a program of the person running the tests.
const SHORTCUT = "Control+Alt+Shift+F11";

let data: ReturnType<typeof dataDir>;
let running: Awaited<ReturnType<typeof launch>> | undefined;
const file = (name: string) => path.join(data.dir, name);
const env = () => ({
  UNMETERED_TEST_MODEL: "http://127.0.0.1:9/ 5 unused",
  UNMETERED_TEST_ENGINE: ENGINE,
  UNMETERED_TEST_MIC: "tone",
  UNMETERED_TEST_SAVE: file("export.txt"),
  UNMETERED_TEST_INSERT: file("inserted.txt"),
  UNMETERED_TEST_LINK: file("link.txt"),
});
/** Empty until the first change. */
const saved = () =>
  existsSync(file("settings.json"))
    ? JSON.parse(readFileSync(file("settings.json"), "utf8"))
    : {};

test.beforeEach(() => {
  data = dataDir();
  mkdirSync(file("models"), { recursive: true });
  writeFileSync(path.join(file("models"), "ggml-base.bin"), "model");
});
test.afterEach(async () => {
  await running?.close();
  running = undefined;
  await data.remove();
});

async function open(extra?: Record<string, string>) {
  running = await launch(data.dir, { ...env(), ...extra });
  return running.page;
}

/** A second start hands its argument to the running app and ends. */
async function shortcut(direction: "down" | "up") {
  const second = start(data.dir, undefined, env(), [`--shortcut-${direction}`]);
  await once(second, "exit");
}

async function turnOn(page: Page) {
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: /^Shortcut:/ }).click();
  await page.keyboard.press(SHORTCUT);
  await expect(
    page.getByRole("button", { name: "Shortcut: Ctrl + Alt + Shift + F11" }),
  ).toBeVisible();
  await page.getByRole("switch", { name: "Dictate into other apps" }).click();
  await expect.poll(() => saved().dictation).toBe(true);
  return overlayOf(page);
}

async function overlayOf(page: Page) {
  const find = () =>
    page
      .context()
      .pages()
      .find((p) => p.url().includes("overlay"));
  await expect.poll(() => Boolean(find())).toBe(true);
  const overlay = find();
  if (!overlay) throw new Error("No dictation bar");
  await overlay.waitForLoadState();
  return overlay;
}

test("dictated text is inserted and its sound deleted", async () => {
  const page = await open();
  const overlay = await turnOn(page);
  // Only the page scrolls, not the window around it.
  expect(
    await page.evaluate(
      () => document.documentElement.scrollHeight - innerHeight,
    ),
  ).toBe(0);
  await page.screenshot({ path: `${SHOTS}/dictation-settings.png` });

  await shortcut("down");
  await expect(overlay.getByText(/^Listening 0:0/)).toBeVisible();
  // The second word is a guess, which the final text replaces.
  await expect(overlay.getByText("Recorded worlds")).toBeVisible();
  await overlay.screenshot({ path: `${SHOTS}/overlay-listening.png` });
  await shortcut("up"); // means nothing in this mode
  await expect(overlay.getByText(/^Listening 0:01/)).toBeVisible();
  await shortcut("down");
  await expect(overlay.getByText("Inserted 2 words")).toBeVisible();
  await overlay.screenshot({ path: `${SHOTS}/overlay-inserted.png` });
  expect(readFileSync(file("inserted.txt"), "utf8")).toBe("Recorded words.");
  expect(existsSync(file("dictation/dictation.wav"))).toBe(false);
  await expect(overlay.getByText("Inserted")).toHaveCount(0);
  // Dictated text is not kept in the list.
  await page.getByRole("button", { name: "Transcribe" }).click();
  await expect(page.getByRole("listitem")).toHaveCount(0);
});

test("holding works, and cancelling inserts nothing", async () => {
  const page = await open();
  const overlay = await turnOn(page);
  await page.getByRole("switch", { name: "Show words while I speak" }).click();
  await expect.poll(() => saved().live_words).toBe(false);
  await page.getByLabel("How it listens").selectOption("hold");
  await expect.poll(() => saved().hold).toBe(true);

  await shortcut("down");
  await expect(overlay.getByText(/^Listening/)).toBeVisible();
  await expect(overlay.getByText("Esc cancels")).toBeVisible();
  await expect(overlay.getByText("Recorded")).toHaveCount(0);
  await overlay.getByRole("button", { name: "Cancel dictation" }).click();
  await expect(overlay.getByText(/^Listening/)).toHaveCount(0);
  expect(existsSync(file("inserted.txt"))).toBe(false);
  expect(existsSync(file("dictation/dictation.wav"))).toBe(false);

  await shortcut("down");
  await expect(overlay.getByText(/^Listening/)).toBeVisible();
  await shortcut("up");
  await expect(overlay.getByText("Inserted 2 words")).toBeVisible();
});

test("the bar says so when there may be no text field", async () => {
  for (const [field, title, detail] of [
    ["other", "Copied. Press Ctrl+V to paste it", "Recorded words."],
    ["unknown", "Pasted 2 words", "Not there?"],
  ] as const) {
    const page = await open({ UNMETERED_TEST_FIELD: field });
    const overlay = await (field === "other" ? turnOn(page) : overlayOf(page));
    await shortcut("down");
    await expect(overlay.getByText(/^Listening/)).toBeVisible();
    await shortcut("down");
    await expect(overlay.getByText(title)).toBeVisible();
    await expect(overlay.getByText(detail)).toBeVisible();
    await overlay.screenshot({ path: `${SHOTS}/overlay-${field}.png` });
    await overlay.getByRole("button", { name: "Close" }).click();
    await expect(overlay.getByText(title)).toHaveCount(0);
    await running?.close();
  }
});

test("problems are shown on the bar and can be closed", async () => {
  const page = await open();
  const overlay = await turnOn(page);
  rmSync(path.join(file("models"), "ggml-base.bin"));
  await shortcut("down");
  await expect(overlay.getByText("Download a speech model")).toBeVisible();
  await overlay.screenshot({ path: `${SHOTS}/overlay-problem.png` });
  await overlay.getByRole("button", { name: "Close" }).click();
  await expect(overlay.getByText("Download a speech model")).toHaveCount(0);
});

test("a shortcut that would break typing is refused", async () => {
  const page = await open();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: /^Shortcut:/ }).click();
  await page.keyboard.press("Control+V");
  await expect(page.getByText("Use at least two of Ctrl")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Shortcut: Ctrl + Alt + D" }),
  ).toBeVisible();
});

test("the window closes to the tray only while dictation is on", async () => {
  const page = await open();
  const app = running?.app;
  // Without /F this only asks the windows to close, as their X button does.
  const close = () => spawnSync("taskkill", ["/PID", String(app?.pid)]);
  await turnOn(page);
  close();
  await page.waitForTimeout(1500);
  expect(app?.exitCode).toBeNull();
  const overlay = await overlayOf(page);
  await shortcut("down");
  await expect(overlay.getByText(/^Listening/)).toBeVisible();
  await overlay.getByRole("button", { name: "Cancel dictation" }).click();

  await once(start(data.dir, undefined, env()), "exit"); // shows it again
  await page.getByRole("switch", { name: "Dictate into other apps" }).click();
  await expect.poll(() => saved().dictation).toBe(false);
  close();
  await expect.poll(() => app?.exitCode).toBe(0);
});

test("the chosen microphone is kept, and never silently replaced", async () => {
  const page = await open();
  await page.getByRole("button", { name: "Settings" }).click();
  const select = page.getByLabel("Record and dictate with");
  await select.selectOption({ label: "Test microphone" });
  await expect.poll(() => saved().microphone).toBe("test");
  await running?.close();

  writeFileSync(
    file("settings.json"),
    JSON.stringify({ ...saved(), microphone: "unplugged" }),
  );
  const again = await open();
  await again.getByRole("button", { name: "Record", exact: true }).click();
  await expect(again.getByRole("alert")).toContainText("is not connected");
  await again.getByRole("button", { name: "Settings" }).click();
  const chosen = again.getByLabel("Record and dictate with");
  await expect(chosen.locator("option:checked")).toHaveText(
    "Chosen microphone (not connected)",
  );
  await chosen.selectOption("");
  await expect.poll(() => saved().microphone).toBe(null);
});

test("supporting is optional and asked for only once", async () => {
  const page = await open();
  const prompt = page.getByRole("region", {
    name: "Support Unmetered Transcribe",
  });
  const link = () =>
    existsSync(file("link.txt")) && readFileSync(file("link.txt"), "utf8");
  await page.getByRole("link", { name: "Support Unmetered Labs" }).click();
  await expect.poll(link).toMatch(/^https:\/\/github\.com\/sponsors\//);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("link", { name: "Star us on GitHub" }).click();
  await expect.poll(link).toMatch(/\/unmetered$/);

  // The fifth thing that works, here saving a transcript, allows the prompt.
  await page.evaluate(() =>
    localStorage.setItem(
      "unmetered-support",
      JSON.stringify({ v: 1, uses: 4, dismissed: false }),
    ),
  );
  await page.getByRole("button", { name: "Transcribe" }).click();
  await expect(prompt).toHaveCount(0);
  await page.getByRole("button", { name: "Record", exact: true }).click();
  await page.getByRole("button", { name: "Stop and transcribe" }).click();
  await page.getByRole("button", { name: /^Recording 20/ }).click();
  await page.getByRole("button", { name: "Save as" }).click();
  await page.getByRole("menuitem", { name: "Plain text (TXT)" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Transcribe" }).click();
  await expect(prompt).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/support-prompt.png` });
  await prompt.getByRole("button", { name: "Don't show this again" }).click();
  await page.reload();
  await page.getByRole("button", { name: "Record", exact: true }).waitFor();
  await expect(prompt).toHaveCount(0);
});
