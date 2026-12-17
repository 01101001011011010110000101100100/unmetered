import { expect, test, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { dataDir, launch } from "./harness";

// The stand-in engine reads what is said and who speaks from the "media file".
// Real voices are checked separately.
const ENGINE = path.resolve(
  import.meta.dirname,
  "../../../target/debug/examples/fake_engine.exe",
);
const SHOTS = path.resolve(import.meta.dirname, ".results/screens");
const FILE = Buffer.from("model");
const TEXT = `say 0 4000  Welcome back to the show.
say 4000 9000  Today we talk about gardens, and Maria is here again.
say 9000 16000  Thank you. Is it too late to plant tomatoes?
say 16000 20000  I get that question every week.
say 20000 21000  Not at all.
language en
done
`;
const VOICES = `speakers-turn 0 9000 0
speakers-turn 9000 20000 1
speakers-turn 20000 21000 0
`;

let data: ReturnType<typeof dataDir>;
let running: Awaited<ReturnType<typeof launch>> | undefined;
let server: Server;
const media = () => path.join(data.dir, "Garden show.mp3");
const saved = () => path.join(data.dir, "export.txt");

test.beforeEach(async () => {
  data = dataDir();
  mkdirSync(path.join(data.dir, "models"), { recursive: true });
  writeFileSync(path.join(data.dir, "models", "ggml-base.bin"), FILE);
  server = createServer((_, res) => res.end(FILE)).listen(0, "127.0.0.1");
  await once(server, "listening");
});
test.afterEach(async () => {
  await running?.close();
  running = undefined;
  server.close();
  await data.remove();
});

async function open() {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No port");
  const hash = createHash("sha256").update(FILE).digest("hex");
  running = await launch(data.dir, {
    UNMETERED_TEST_MODEL: `http://127.0.0.1:${address.port}/ ${FILE.length} ${hash}`,
    UNMETERED_TEST_ENGINE: ENGINE,
    UNMETERED_TEST_PICK: media(),
    UNMETERED_TEST_SAVE: saved(),
  });
  return running.page;
}

async function openTranscript(page: Page) {
  await page.getByRole("button", { name: "Garden show.mp3" }).click();
  await expect(page.getByText("Welcome back to the show.")).toBeVisible();
}
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${SHOTS}/${name}.png`, animations: "disabled" });
/** The names above the parts, in order. */
const names = (page: Page) =>
  page.getByRole("button", { name: /, change speaker$/ });

test("speakers are labelled, renamed, corrected and exported", async () => {
  writeFileSync(media(), TEXT + VOICES);
  let page = await open();
  await page.getByRole("button", { name: "Add files" }).click();
  await openTranscript(page);
  await page.getByRole("button", { name: "Label speakers" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("two small models")).toBeVisible();
  await shot(page, "speakers-dialog");
  await dialog.getByRole("button", { name: /^Download/ }).click();
  await expect(names(page)).toHaveText(["Person 1", "Person 2", "Person 1"]);
  await expect(dialog).toHaveCount(0);
  expect(readdirSync(path.join(data.dir, "models"))).toHaveLength(3);

  await names(page).nth(1).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("Maria");
  await page.keyboard.press("Enter");
  await expect(names(page)).toHaveText(["Person 1", "Maria", "Person 1"]);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await shot(page, `speakers-${colorScheme}`);
  }

  // One sentence was said by someone else.
  await page.getByRole("button", { name: "Change speaker at 0:16" }).click();
  await shot(page, "speakers-menu");
  await page.getByRole("menuitem", { name: "Someone else" }).click();
  await expect(names(page)).toHaveText([
    "Person 1",
    "Maria",
    "Person 2",
    "Person 1",
  ]);
  await names(page).nth(2).click();
  await page.getByRole("menuitemcheckbox", { name: "Person 1" }).click();
  await expect(names(page)).toHaveText(["Person 1", "Maria", "Person 1"]);

  await page.getByRole("button", { name: "Save as" }).click();
  await page.getByRole("menuitem", { name: "Plain text (TXT)" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect(readFileSync(saved(), "utf8")).toBe(
    "Person 1: Welcome back to the show. Today we talk about gardens, and Maria is here again.\n\n" +
      "Maria: Thank you. Is it too late to plant tomatoes?\n\n" +
      "Person 1: I get that question every week. Not at all.\n",
  );

  await page.setViewportSize({ width: 464, height: 380 });
  const overflow = await page.evaluate(() => {
    const main = document.querySelector("main");
    return main ? main.scrollWidth - main.clientWidth : -1;
  });
  await shot(page, "speakers-narrow");
  expect(overflow).toBe(0);

  await running?.close();
  page = await open();
  await openTranscript(page);
  await expect(names(page)).toHaveText(["Person 1", "Maria", "Person 1"]);
  await page.getByRole("button", { name: "Speakers" }).click();
  await page.getByRole("menuitem", { name: "Label again" }).click();
  await page.getByLabel("How many people speak?").selectOption("2");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Label speakers" })
    .click();
  await expect(names(page)).toHaveText(["Person 1", "Person 2", "Person 1"]);
  await page.getByRole("button", { name: "Speakers" }).click();
  await page.getByRole("menuitem", { name: "Remove labels" }).click();
  await expect(names(page)).toHaveCount(0);

  const log = readFileSync(path.join(data.dir, "logs/transcribe.log"), "utf8");
  for (const secret of ["Garden", "Maria", "tomatoes"])
    expect(log).not.toContain(secret);
});

test("labelling can be cancelled, and a failure is explained", async () => {
  writeFileSync(media(), `${TEXT}speakers-turn 0 9000 0\nspeakers-wait\n`);
  for (const name of ["speaker-turns.onnx", "speaker-voices.onnx"])
    writeFileSync(path.join(data.dir, "models", name), FILE);
  const page = await open();
  await page.getByRole("button", { name: "Add files" }).click();
  await openTranscript(page);
  const start = async () => {
    await page.getByRole("button", { name: "Label speakers" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Label speakers" })
      .click();
  };
  await start();
  const bar = page.getByRole("progressbar", { name: "Labelling speakers" });
  await expect(bar).toHaveAttribute("aria-valuenow", "100");
  await shot(page, "speakers-running");
  await expect(
    page.getByRole("button", { name: "Welcome back to the show." }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(bar).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Welcome back to the show." }),
  ).toBeVisible();

  writeFileSync(media(), `${TEXT}speakers-fail unreadable\n`);
  await start();
  await expect(page.getByRole("alert")).toContainText("may have been moved");
  await expect(names(page)).toHaveCount(0);
});
