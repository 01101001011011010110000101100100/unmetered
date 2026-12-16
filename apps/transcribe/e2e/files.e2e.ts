import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { dataDir, launch } from "./harness";

// The real engine is replaced by `examples/fake_engine.rs`, for which a "media
// file" is a list of things to say. Real speech is checked separately.
const ENGINE = path.resolve(
  import.meta.dirname,
  "../../../target/debug/examples/fake_engine.exe",
);
const SHOTS = path.resolve(import.meta.dirname, ".results/screens");
const TALK = `say 0 2500  Hello and welcome.
say 2500 65000  This is a test.
language en
done
`;

let data: ReturnType<typeof dataDir>;
let running: Awaited<ReturnType<typeof launch>> | undefined;
const media = () => path.join(data.dir, "Team talk.mp3");
const saved = () => path.join(data.dir, "export.srt");

test.beforeEach(() => {
  data = dataDir();
});
test.afterEach(async () => {
  await running?.close();
  running = undefined;
  await data.remove();
});

async function open(withModel = true) {
  if (withModel) {
    mkdirSync(path.join(data.dir, "models"), { recursive: true });
    writeFileSync(path.join(data.dir, "models", "ggml-base.bin"), "model");
  }
  running = await launch(data.dir, {
    UNMETERED_TEST_MODEL: "http://127.0.0.1:9/ 5 unused",
    UNMETERED_TEST_ENGINE: ENGINE,
    UNMETERED_TEST_PICK: media(),
    UNMETERED_TEST_SAVE: saved(),
  });
  return running.page;
}
const row = (page: Page) =>
  page.getByRole("listitem").filter({ hasText: "Team talk.mp3" });
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${SHOTS}/${name}.png`, animations: "disabled" });

test("without a model the page leads to the models", async () => {
  const page = await open(false);
  await page.getByRole("button", { name: "Choose a model" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Models");
});

test("a file is transcribed, corrected, exported and deleted", async () => {
  writeFileSync(media(), TALK);
  let page = await open();
  await shot(page, "files-empty");
  await page.getByLabel("Spoken language").selectOption("en");
  await page.getByRole("button", { name: "Add files" }).click();
  await expect(row(page).getByText("English")).toBeVisible();
  await shot(page, "files-done");

  await row(page).getByRole("button", { name: "Open" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await page.getByRole("button", { name: "Hello and welcome." }).click();
  const editor = page.getByRole("textbox");
  await editor.fill("Not kept");
  await editor.press("Escape");
  const first = page.getByRole("button", { name: "Hello and welcome." });
  await expect(first).toBeFocused();
  await first.press("Enter");
  await editor.fill("Good morning.");
  await editor.press("Enter");
  await expect(
    page.getByRole("button", { name: "Good morning." }),
  ).toBeFocused();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await shot(page, `transcript-${colorScheme}`);
  }

  await page.getByRole("button", { name: "Save as" }).click();
  await page.getByRole("menuitem", { name: "Subtitles (SRT)" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect(readFileSync(saved(), "utf8")).toBe(
    "1\n00:00:00,000 --> 00:00:02,500\nGood morning.\n\n" +
      "2\n00:00:02,500 --> 00:01:05,000\nThis is a test.\n\n",
  );

  // Transcripts stay after a restart, until they are deleted.
  await running?.close();
  page = await open();
  await row(page).getByRole("button", { name: "Open" }).click();
  await expect(page.getByText("Good morning.")).toBeVisible();
  await page.getByRole("button", { name: "All files" }).click();
  await row(page).getByRole("button", { name: "Delete" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(row(page)).toHaveCount(0);
  expect(readdirSync(path.join(data.dir, "transcripts"))).toEqual([]);

  const log = readFileSync(path.join(data.dir, "logs/transcribe.log"), "utf8");
  for (const secret of ["Team talk", "Hello", "morning"])
    expect(log).not.toContain(secret);
});

test("text appears while working, and cancelling can be undone", async () => {
  writeFileSync(media(), "say 0 1000  First words.\nwait\n");
  const page = await open();
  await page.getByRole("button", { name: "Add files" }).click();
  await expect(row(page).getByRole("progressbar")).toHaveAttribute(
    "aria-valuenow",
    "50",
  );
  await shot(page, "files-running");
  await row(page).getByRole("button", { name: "Open" }).click();
  await expect(page.getByText("First words.")).toBeVisible();
  await page.getByRole("button", { name: "All files" }).click();
  await row(page).getByRole("button", { name: "Cancel" }).click();
  await expect(row(page).getByText("Cancelled")).toBeVisible();

  writeFileSync(media(), TALK);
  await row(page).getByRole("button", { name: "Try again" }).click();
  await expect(row(page).getByRole("button", { name: "Open" })).toBeVisible();
  await expect(row(page).getByText("Fast")).toBeVisible();
});

test("a file that cannot be used is explained", async () => {
  writeFileSync(media(), "fail unsupported\n");
  const page = await open();
  await page.getByRole("button", { name: "Add files" }).click();
  await expect(row(page).getByText("Windows cannot play")).toBeVisible();
  await page.setViewportSize({ width: 464, height: 380 });
  const overflow = await page.evaluate(() => {
    const main = document.querySelector("main");
    return main ? main.scrollWidth - main.clientWidth : -1;
  });
  await shot(page, "files-narrow");
  expect(overflow).toBe(0);
});
