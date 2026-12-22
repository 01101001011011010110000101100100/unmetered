import { expect, test, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { dataDir, launch, start } from "./harness";
import { zip } from "./zip";

// Every model is replaced by this file from a server on this PC, so the tests
// never use the internet.
const FILE = Buffer.alloc(4_000_000, "unmetered test model ");
const SHA256 = createHash("sha256").update(FILE).digest("hex");
const SHOTS = path.resolve(import.meta.dirname, ".results/screens");
const ENGINE = path.resolve(
  import.meta.dirname,
  "../../../target/debug/examples/fake_voice.exe",
);
const SMALL = "kokoro-82m-q8_0.gguf";
const EXPRESSIVE = "qwen3-tts-12hz-1.7b-customvoice-q8_0.gguf";
const CLONING = "qwen3-tts-12hz-1.7b-base-q8_0_v2.gguf";
const DESCRIPTION = "qwen3-tts-12hz-1.7b-voicedesign-q8_0.gguf";
const LANGUAGES = "chatterbox-q8_0.gguf";

let data: ReturnType<typeof dataDir>;
let running: Awaited<ReturnType<typeof launch>> | undefined;
let server: Server;
let requests: number;
/** Bytes to send before the reply stalls. */
let sendUntil: number;
let body: Buffer;

test.beforeEach(async () => {
  data = dataDir();
  requests = 0;
  sendUntil = Infinity;
  body = FILE;
  server = createServer((_, res) => {
    requests++;
    res.writeHead(200, { "Content-Length": body.length });
    if (sendUntil >= body.length) res.end(body);
    else res.write(body.subarray(0, sendUntil));
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
});

test.afterEach(async () => {
  await running?.close();
  running = undefined;
  server.closeAllConnections();
  server.close();
  await data.remove();
});

async function open(
  to: "Models" | "Speak" | "Voices" = "Models",
  microphone = "tone",
) {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No port");
  running = await launch(data.dir, {
    UNMETERED_TEST_MODEL: `http://127.0.0.1:${address.port}/model ${FILE.length} ${SHA256}`,
    UNMETERED_TEST_ENGINE: ENGINE,
    UNMETERED_TEST_MIC: microphone,
    UNMETERED_TEST_SAVE: path.join(data.dir, "saved"),
  });
  const { page } = running;
  await page.getByRole("navigation").getByRole("button", { name: to }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(to);
  return page;
}

const card = (page: Page, name: string) =>
  page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name, exact: true }),
  });
const button = (page: Page, model: string, name: string | RegExp) =>
  card(page, model).getByRole("button", { name });
const files = () => {
  const dir = path.join(data.dir, "models");
  return existsSync(dir) ? readdirSync(dir) : [];
};
const overflow = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector("main");
    return main ? main.scrollWidth - main.clientWidth : -1;
  });

test("a model is downloaded once, kept after a restart and deleted", async () => {
  let page = await open();
  await expect(page.getByRole("listitem")).toHaveCount(7);
  await button(page, "Small", /^Download/).click();
  await expect(page.getByText("Small is installed")).toBeVisible();
  expect(files()).toEqual([SMALL]);

  await running?.close();
  page = await open();
  await button(page, "Small", "Delete").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(files()).toEqual([SMALL]);
  await button(page, "Small", "Delete").click();
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect(button(page, "Small", /^Download/)).toBeVisible();
  expect(files()).toEqual([]);
  expect(requests).toBe(1);
});

const install = (...names: string[]) => {
  mkdirSync(path.join(data.dir, "models"));
  for (const name of [SMALL, ...names])
    writeFileSync(path.join(data.dir, "models", name), FILE);
};
const say = async (page: Page, text: string) => {
  await page.getByLabel("Text to speak").fill(text);
  await page
    .getByRole("region", { name: "New speech" })
    .getByRole("button", { name: "Speak", exact: true })
    .click();
};

test("a text is spoken, played, saved, kept after a restart and deleted", async () => {
  install();
  let page = await open("Speak");
  await page.getByRole("button", { name: /Change voice/ }).click();
  await page.getByRole("button", { name: "Listen to George" }).click();
  await expect(
    page.getByRole("button", { name: /(Stop|Listen to) George/ }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Choose George" }).click();
  await say(page, "Good morning. How are you?");
  await expect(page.getByLabel("Position")).toBeVisible();
  const saved = path.join(data.dir, "saved");
  for (const format of ["WAV", "MP3"]) {
    await page.getByRole("button", { name: "Save sound" }).click();
    await page.getByRole("menuitem", { name: format }).click();
    const isWav = () =>
      existsSync(saved) && readFileSync(saved).subarray(0, 4).equals(RIFF);
    await expect.poll(isWav).toBe(format === "WAV");
    // Also true while the file is missing, so look at what was written.
    await expect.poll(() => readFileSync(saved).length).toBeGreaterThan(5000);
    await expect
      .poll(() => readFileSync(saved).includes("trainedAlgorithmicMedia"))
      .toBe(true);
  }
  await expect(page.getByText("Saved", { exact: true })).toHaveCount(2);
  // The model stays in memory for the next speech, until the user frees it.
  const memory = page.getByRole("region", { name: "Model in memory" });
  await expect(memory).toContainText("Ready to speak");
  await page.screenshot({ path: `${SHOTS}/loaded.png` });
  const free = memory.getByRole("button", { name: "Free the memory" });
  await free.hover();
  await expect(page.getByRole("tooltip")).toContainText("graphics card");
  await page.screenshot({ path: `${SHOTS}/loaded-tip.png` });
  await page.setViewportSize({ width: 464, height: 600 });
  await page.screenshot({ path: `${SHOTS}/loaded-narrow.png` });
  expect(await overflow(page)).toBe(0);
  await page.setViewportSize({ width: 960, height: 680 });
  await free.click();
  await expect(memory).toHaveCount(0);
  await running?.close();

  page = await open("Speak");
  await expect(
    page.getByRole("button", { name: /^Voice: George/ }),
  ).toBeVisible();
  const reuse = page.getByRole("button", { name: "Use this text again" });
  await reuse.hover();
  await expect(page.getByRole("tooltip")).toContainText("Copy this text");
  await page.screenshot({ path: `${SHOTS}/tooltip.png` });
  await reuse.click();
  await expect(page.getByLabel("Text to speak")).toHaveValue(
    "Good morning. How are you?",
  );
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("Today")).toHaveCount(0);
  expect(readdirSync(path.join(data.dir, "speeches"))).toEqual([]);
  const log = readFileSync(path.join(data.dir, "logs/voice.log"), "utf8");
  expect(log).not.toContain("morning");
});

test("making speech can be cancelled, and failures are explained", async () => {
  install();
  const page = await open("Speak");
  await say(page, "Please wait.");
  const bar = page.getByRole("progressbar");
  await expect(bar).toHaveAttribute("aria-valuenow", "100");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await page.getByRole("button", { name: "Delete" }).click();
  await say(page, "Disk.");
  await expect(page.getByRole("alert")).toContainText("disk is not full");
  expect(readdirSync(path.join(data.dir, "speeches"))).toEqual([]);
});

test("a long text is stopped, continued after a restart, and one part redone", async () => {
  install();
  let page = await open("Speak");
  await say(page, "One is here.\nPlease wait.\nThree is here.\nFour is here.");
  await expect(page.getByText(/made/)).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/long-running.png` });
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByText(/Stopped at \d+%/)).toBeVisible();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.getByLabel("Position")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/long-stopped.png` });
  await running?.close();

  page = await open("Speak");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByLabel("Position")).toBeVisible();
  await expect(page.getByText(/Stopped at/)).toHaveCount(0);
  await page.getByRole("button", { name: "Parts" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("listitem")).toHaveCount(4);
  await dialog.getByRole("button", { name: "Play from part 3" }).click();
  await page.screenshot({ path: `${SHOTS}/parts.png` });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: `${SHOTS}/parts-dark.png` });
  await page.emulateMedia({ colorScheme: "light" });
  await dialog.getByRole("button", { name: /^Change part 3/ }).click();
  await page.screenshot({ path: `${SHOTS}/parts-edit.png` });
  const words = dialog.getByLabel("Words of this part");
  await words.fill("Three was changed.");
  await dialog
    .getByRole("button", { name: "Say it again", exact: true })
    .click();
  await expect(words).toHaveCount(0);
  await expect(dialog.getByText("Three was changed.")).toBeVisible();
  // Stopping leaves the old one.
  await dialog.getByRole("button", { name: /^Change part 2/ }).click();
  await words.fill("Wait again.");
  await dialog
    .getByRole("button", { name: "Say it again", exact: true })
    .click();
  await dialog.getByRole("button", { name: "Stop" }).click();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  // The keyboard stays where it was.
  await page.keyboard.press("Tab");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  const pen = dialog.getByRole("button", { name: /^Change part 2/ });
  await expect(pen).toBeFocused();
  // The first closes its tooltip.
  await expect(page.getByRole("tooltip")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Parts" })).toBeFocused();
  await page.getByRole("button", { name: "Use this text again" }).click();
  await expect(page.getByLabel("Text to speak")).toHaveValue(
    "One is here.\nPlease wait.\nThree was changed.\nFour is here.",
  );
});

test("chapters of a PDF and an EPUB are read", async () => {
  install();
  const page = await open("Speak");
  const upload = (name: string, buffer: Buffer) =>
    page
      .locator("input[type=file]")
      .setInputFiles({ name, mimeType: "application/octet-stream", buffer });
  const text = page.getByLabel("Text to speak");
  const dialog = page.getByRole("dialog");

  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont("Helvetica");
  for (const [i, lines] of [
    ["It was a won-", "derful day and"],
    ["everybody knew.", "Then it ended."],
    ["Not this one."],
  ].entries()) {
    const paper = pdf.addPage([400, 600]);
    lines.forEach((line, n) =>
      paper.drawText(line, { x: 50, y: 500 - n * 14, size: 11, font }),
    );
    paper.drawText(String(i + 1), { x: 200, y: 30, size: 9, font });
  }
  await upload("day.pdf", Buffer.from(await pdf.save()));
  await expect(dialog).toContainText("day.pdf");
  await dialog.getByLabel("To the end of").selectOption("Page 2");
  await expect(dialog.getByRole("status")).toContainText("About a minute");
  await page.screenshot({ path: `${SHOTS}/chapters.png` });
  await dialog.getByRole("button", { name: "Use this text" }).click();
  await expect(text).toHaveValue(
    "It was a wonderful day and everybody knew. Then it ended.",
  );
  await expect(text).toBeFocused();

  const chapter = (title: string) =>
    `<html xmlns="http://www.w3.org/1999/xhtml"><head><title/></head><body><h1>${title}</h1><p>Words.</p></body></html>`;
  const book = zip({
    "META-INF/container.xml":
      '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="b.opf"/></rootfiles></container>',
    "b.opf":
      '<package xmlns="http://www.idpf.org/2007/opf"><manifest><item id="a" href="a.xhtml"/><item id="b" href="b.xhtml"/><item id="n" href="n.ncx" media-type="application/x-dtbncx+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>',
    "n.ncx":
      '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap><navPoint><navLabel><text>First</text></navLabel><content src="a.xhtml"/></navPoint><navPoint><navLabel><text>Second</text></navLabel><content src="b.xhtml"/></navPoint></navMap></ncx>',
    "a.xhtml": chapter("First"),
    "b.xhtml": chapter("Second"),
  });
  await upload("book.epub", book);
  await dialog.getByLabel("From").selectOption("Second");
  await dialog.getByRole("button", { name: "Use this text" }).click();
  await expect(text).toHaveValue("Second\n\nWords.");

  await upload("broken.pdf", Buffer.from("%PDF-1.7 nothing"));
  await expect(page.getByText(/This PDF is damaged/)).toBeVisible();
});

const choose = async (page: Page, voice: string, list = "Ready-made") => {
  await page.getByRole("button", { name: /Change voice/ }).click();
  await page.getByRole("radio", { name: list }).click();
  await page.screenshot({ path: `${SHOTS}/choose-voice.png` });
  await page.getByRole("button", { name: `Choose ${voice}` }).click();
};

test("each voice shows only what its model understands", async () => {
  install(EXPRESSIVE);
  let page = await open("Speak");
  await expect(page.getByLabel("Speed")).toBeVisible();
  await expect(page.getByLabel("Language")).toHaveCount(0);
  await choose(page, "Ryan");
  await expect(page.getByLabel("Speed")).toHaveCount(0);
  await page.getByLabel("How to say it").fill("whispering");
  await page.getByLabel("Language").selectOption({ label: "German" });
  await page.screenshot({ path: `${SHOTS}/expressive.png` });
  await say(page, "Guten Morgen.");
  await expect(page.getByText("Ryan · whispering · 0:00")).toBeVisible();
  // Without its model the voice leads to the download.
  await choose(page, "Turbo");
  await expect(page.getByRole("button", { name: "Get Turbo" })).toBeVisible();
  await running?.close();

  page = await open("Speak");
  await expect(page.getByLabel("Language")).toHaveValue("de");
  await expect(page.getByLabel("How to say it")).toHaveValue("");
  await page.getByRole("button", { name: "Use this text again" }).click();
  await expect(page.getByLabel("How to say it")).toHaveValue("whispering");
});

const create = async (page: Page, kind: string) => {
  await page.getByRole("button", { name: "New voice" }).click();
  await page.getByRole("menuitem", { name: kind }).click();
};
const dialogOf = (page: Page) => page.getByRole("dialog");
const RIFF = Buffer.from("RIFF");
const voiceFiles = () => {
  const dir = path.join(data.dir, "voices");
  return existsSync(dir) ? readdirSync(dir) : [];
};

test("a recorded voice is cloned, used and deleted", async () => {
  install(CLONING, LANGUAGES);
  let page = await open("Voices");
  await expect(page.getByText("Your PC makes each preview")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/voices.png` });
  await create(page, "Clone a voice");
  const dialog = dialogOf(page);
  const save = dialog.getByRole("button", { name: "Save voice" });
  await dialog.getByRole("button", { name: "Record" }).click();
  await expect(dialog.getByText("Test microphone")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/recording.png` });
  await dialog.getByRole("button", { name: "Stop" }).click();
  await expect(dialog.getByRole("alert")).toContainText("too short");
  await dialog.getByRole("button", { name: "Record" }).click();
  await expect(dialog.getByText("Recording 0:04")).toBeVisible();
  await dialog.getByRole("button", { name: "Stop" }).click();
  await dialog.getByLabel("What is said").fill("Just a tone.");
  await dialog.getByLabel("Name").fill("Tina");
  await dialog.getByRole("button", { name: "Play sample" }).click();
  // Only with the person's permission.
  await expect(save).toBeDisabled();
  await dialog.getByRole("checkbox").click();
  await page.screenshot({ path: `${SHOTS}/clone.png` });
  await save.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Speak");
  expect(voiceFiles()).toHaveLength(2);

  await say(page, "Hello there.");
  await expect(page.getByText("Tina · 0:00")).toBeVisible();
  // Another model brings its own languages and settings.
  await page
    .getByLabel("Model", { exact: true })
    .selectOption("Cloning, more languages");
  await expect(page.getByLabel("Language")).toHaveValue("en");
  await page.getByLabel("Language").selectOption({ label: "Polish" });
  await page.getByLabel("Emotion").selectOption({ label: "Strong" });
  await page.screenshot({ path: `${SHOTS}/languages.png` });
  await say(page, "Dzień dobry.");
  await expect(page.getByText("Tina · 0:00")).toHaveCount(2);
  await running?.close();

  page = await open("Voices");
  await page.getByRole("radio", { name: "Mine (1)" }).click();
  await page.getByRole("button", { name: "Listen to Tina" }).click();
  await page.getByRole("button", { name: "Delete Tina" }).click();
  await dialogOf(page).getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("radio", { name: "Mine (0)" })).toBeVisible();
  expect(voiceFiles()).toEqual([]);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Speak" })
    .click();
  await expect(page.getByText("Tina · 0:00")).toHaveCount(2);
  const log = readFileSync(path.join(data.dir, "logs/voice.log"), "utf8");
  for (const word of ["Tina", "tone", "Hello"]) expect(log).not.toContain(word);
});

/** Stereo, 44.1 kHz. */
function soundFile(seconds: number) {
  const bytes = seconds * 44_100 * 4;
  const wav = Buffer.alloc(44 + bytes);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(bytes + 36, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(44_100, 24);
  wav.writeUInt32LE(176_400, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(bytes, 40);
  for (let i = 0; i < bytes / 2; i++)
    wav.writeInt16LE(Math.round(8000 * Math.sin(i / 40)), 44 + i * 2);
  return { name: "sound.wav", mimeType: "audio/wav", buffer: wav };
}

test("a voice is cloned from a file, and problems are explained", async () => {
  install(CLONING);
  const page = await open("Voices", "denied");
  await create(page, "Clone a voice");
  const dialog = dialogOf(page);
  await dialog.getByRole("button", { name: "Record" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Privacy & security");
  const file = dialog.locator("input[type=file]");
  await file.setInputFiles({
    name: "notes.mp3",
    mimeType: "audio/mpeg",
    buffer: Buffer.from("not a sound"),
  });
  await expect(dialog.getByRole("alert")).toContainText("could not be read");
  await file.setInputFiles(soundFile(30));
  // A long file is shortened.
  await expect(dialog.getByText(/^0:(1\d|20)$/)).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect.poll(voiceFiles).toEqual([]);
});

test("a voice is made from a description", async () => {
  install(CLONING, DESCRIPTION);
  const page = await open("Voices");
  await create(page, "Describe a voice");
  const dialog = dialogOf(page);
  const words = dialog.getByLabel("Description");
  await words.fill("wait");
  await dialog.getByRole("button", { name: "Make the voice" }).click();
  await dialog.getByRole("button", { name: "Stop", exact: true }).click();
  await dialog.getByRole("button", { name: /^Old storyteller/ }).click();
  await dialog.getByRole("button", { name: "Make the voice" }).click();
  await expect(dialog.getByRole("radio")).toHaveCount(1);
  await dialog.getByRole("button", { name: "Make another" }).click();
  await expect(dialog.getByRole("radio")).toHaveCount(2);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await dialog.getByRole("radio", { name: "Voice 1" }).check();
  await page.screenshot({ path: `${SHOTS}/describe.png` });
  await page.setViewportSize({ width: 464, height: 380 });
  await page.screenshot({ path: `${SHOTS}/describe-narrow.png` });
  await dialog.getByRole("button", { name: "Save voice" }).click();
  await expect(
    page.getByText("“Old storyteller, warm and gravelly”"),
  ).toBeVisible();
  expect(await overflow(page)).toBe(0);
  await expect.poll(voiceFiles).toHaveLength(2);
  await say(page, "Once upon a time.");
  await expect(page.getByText("New voice · 0:00")).toBeVisible();
});

test("making voices leads to the model it needs", async () => {
  install();
  const page = await open("Voices");
  await create(page, "Describe a voice");
  await expect(page.getByRole("status").first()).toBeAttached();
  await page
    .getByRole("button", { name: "Get Voice from a description" })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Models");
});

test("models that are already in the folder are found", async () => {
  install(LANGUAGES);
  const page = await open();
  await expect(page.getByText("Installed", { exact: true })).toHaveCount(2);
  await expect(button(page, "Small", "Delete")).toBeVisible();
  // Deleting one leaves the other.
  await button(page, "Cloning, more languages", "Delete").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(page.getByText("Installed", { exact: true })).toHaveCount(1);
  expect(files()).toEqual([SMALL]);
  expect(requests).toBe(0);
});

test("progress is shown and cancelling leaves nothing behind", async () => {
  sendUntil = 2_000_000;
  const page = await open();
  await button(page, "Cloning", /^Download/).focus();
  await page.keyboard.press("Enter");
  const bar = card(page, "Cloning").getByRole("progressbar");
  await expect(bar).toHaveAttribute("aria-valuenow", "50");
  await button(page, "Small", /^Download/).click();
  await expect(page.getByText("Another model is still")).toBeVisible();
  await button(page, "Cloning", "Cancel").click();
  await expect(bar).toHaveCount(0);
  expect(files()).toEqual([]);
});

test("a file that does not match is refused and explained", async () => {
  body = Buffer.alloc(FILE.length, "something else ");
  const page = await open();
  await button(page, "Turbo", /^Download/).click();
  await expect(card(page, "Turbo").getByRole("alert")).toContainText(
    "did not match",
  );
  expect(files()).toEqual([]);
  const log = readFileSync(path.join(data.dir, "logs/voice.log"), "utf8");
  expect(log).toContain("Mismatch");
  expect(log).not.toContain("127.0.0.1");
});

test("loads without errors or outside requests, and fits small windows", async () => {
  const page = await open();
  const problems: string[] = [];
  const hosts = new Set<string>();
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("request", (r) => hosts.add(new URL(r.url()).hostname));
  await page.reload();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Models" })
    .click();
  await expect(page.getByText("This PC:")).toBeVisible();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.screenshot({
      path: `${SHOTS}/models-${colorScheme}.png`,
      animations: "disabled",
    });
  }
  await page.setViewportSize({ width: 464, height: 380 });
  expect(await overflow(page)).toBe(0);
  await page.screenshot({ path: `${SHOTS}/models-narrow.png` });
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByText("Version 1.0.0")).toBeVisible();
  expect(await overflow(page)).toBe(0);
  expect(problems).toEqual([]);
  expect([...hosts].sort()).toEqual(["ipc.localhost", "tauri.localhost"]);
});

test("the theme survives a restart", async () => {
  let page = await open();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("radio", { name: "Dark" }).click();
  await expect(page.getByRole("radio", { name: "Dark" })).toBeChecked();
  await page.screenshot({ path: `${SHOTS}/settings.png` });
  await running?.close();
  page = await open();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("radio", { name: "Dark" })).toBeChecked();
});

test("a second launch hands over to the open window", async () => {
  await open();
  const [code] = await once(start(data.dir), "exit");
  expect(code).toBe(0);
  expect(running?.app.exitCode).toBeNull();
});

test("the page cannot call anything beyond the app's own commands", async () => {
  const page = await open();
  const refused = await page.evaluate(async () => {
    const { invoke } = (
      window as unknown as {
        __TAURI_INTERNALS__: { invoke: (c: string) => Promise<unknown> };
      }
    ).__TAURI_INTERNALS__;
    const commands = ["plugin:window|close", "plugin:webview|create_webview"];
    return Promise.all(
      commands.map((c) =>
        invoke(c).then(
          () => false,
          (e) => String(e).includes("not allowed"),
        ),
      ),
    );
  });
  expect(refused).toEqual([true, true]);
});

/** Controls that a screen reader could not name, and texts that are too pale. */
async function problemsFor(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  await cdp.detach();
  const controls =
    /^(button|link|textbox|combobox|slider|radio|switch|checkbox|progressbar|dialog|image|menuitem)$/;
  const nameless = nodes.filter(
    (n) =>
      !n.ignored &&
      controls.test(String(n.role?.value)) &&
      !String(n.name?.value ?? "").trim(),
  );
  const pale = await page.evaluate(() => {
    const canvas = document.createElement("canvas").getContext("2d", {
      willReadFrequently: true,
    })!;
    const paint = (colors: string[]) => {
      canvas.clearRect(0, 0, 1, 1);
      for (const color of colors) {
        canvas.fillStyle = color;
        canvas.fillRect(0, 0, 1, 1);
      }
      const [r = 0, g = 0, b = 0] = [...canvas.getImageData(0, 0, 1, 1).data]
        .slice(0, 3)
        .map((c) => c / 255)
        .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const found: string[] = [];
    const scope = document.querySelector("[role=dialog]") ?? document.body;
    for (const element of scope.querySelectorAll<HTMLElement>("*")) {
      const own = [...element.childNodes].some(
        (n) => n.nodeType === 3 && n.textContent?.trim(),
      );
      if (!own || !element.checkVisibility() || element.closest(":disabled"))
        continue;
      if (element.closest("option") || element.offsetWidth < 2) continue;
      const behind: string[] = [];
      for (let e: HTMLElement | null = element; e; e = e.parentElement)
        behind.unshift(getComputedStyle(e).backgroundColor);
      const back = paint(["white", ...behind]);
      const text = paint(["white", ...behind, getComputedStyle(element).color]);
      const [light, dark] = [Math.max(back, text), Math.min(back, text)];
      const contrast = (light + 0.05) / (dark + 0.05);
      if (contrast < 4.5)
        found.push(
          `${contrast.toFixed(1)} ${element.textContent?.slice(0, 40)}`,
        );
    }
    return found;
  });
  return [
    ...nameless.map((n) => `no name: ${n.role?.value} ${n.backendDOMNodeId}`),
    ...pale,
  ];
}

test("every page can be used with a screen reader and the keyboard", async () => {
  install(EXPRESSIVE, CLONING, DESCRIPTION, LANGUAGES);
  const page = await open("Speak");
  await say(page, "One is here.\nTwo is here.");
  await expect(page.getByLabel("Position")).toBeVisible();
  const nav = page.getByRole("navigation");
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    for (const name of ["Voices", "Models", "Settings", "Speak"]) {
      await nav.getByRole("button", { name }).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
      await page.waitForTimeout(300); // colors change slowly
      expect
        .soft(await problemsFor(page), `${name}, ${colorScheme}`)
        .toEqual([]);
    }
    for (const button of ["Parts", /Change voice/]) {
      await page.getByRole("button", { name: button }).click();
      await page.waitForTimeout(300);
      expect
        .soft(await problemsFor(page), `${button}, ${colorScheme}`)
        .toEqual([]);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByRole("button", { name: button })).toBeFocused();
    }
  }
  // Tab reaches every control, each with a visible outline.
  const count = await page.evaluate(
    () =>
      [
        ...document.querySelectorAll<HTMLElement>(
          "a,button,input,select,textarea",
        ),
      ].filter(
        (e) =>
          e.checkVisibility() && !e.matches(":disabled") && e.tabIndex >= 0,
      ).length,
  );
  const reached = new Set<string>();
  for (let i = 0; i < count + 3; i++) {
    await page.keyboard.press("Tab");
    const at = await page.evaluate(() => {
      const e = document.activeElement as HTMLElement;
      const style = getComputedStyle(e);
      const all = [...document.querySelectorAll("*")];
      const seen =
        style.outlineStyle !== "none" && style.outlineWidth !== "0px";
      return { id: all.indexOf(e), seen, what: e.outerHTML.slice(0, 80) };
    });
    if (!at.what.startsWith("<body"))
      expect.soft(at.seen, `outline of ${at.what}`).toBe(true);
    reached.add(String(at.id));
  }
  expect(reached.size).toBeGreaterThanOrEqual(count);
});
