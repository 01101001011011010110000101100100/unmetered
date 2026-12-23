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
import { crc32, deflateSync } from "node:zlib";
import { dataDir, launch } from "./harness";

// The downloaded models are replaced by this file from a server on this PC, so
// the tests never use the internet. The stand-in engine copies images.
const FILE = Buffer.alloc(4_000_000, "unmetered test model ");
const SHA256 = createHash("sha256").update(FILE).digest("hex");
const SHOTS = path.resolve(import.meta.dirname, ".results/screens");
const ENGINE = path.resolve(
  import.meta.dirname,
  "../../../target/debug/examples/fake_upscale.exe",
);

let data: ReturnType<typeof dataDir>;
let running: Awaited<ReturnType<typeof launch>> | undefined;
let server: Server;

test.beforeEach(async () => {
  data = dataDir();
  server = createServer((_, res) => {
    res.writeHead(200, { "Content-Length": FILE.length });
    res.end(FILE);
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

/** A real PNG with a pattern. */
function png(width: number, height: number) {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = y * (width * 3 + 1) + 1 + x * 3;
      rows[at] = (x * 255) / width;
      rows[at + 1] = (y * 255) / height;
      rows[at + 2] = (x >> 4) % 2 === (y >> 4) % 2 ? 200 : 60;
    }
  const chunk = (name: string, body: Buffer) => {
    const named = Buffer.concat([Buffer.from(name), body]);
    const ends = Buffer.alloc(8);
    ends.writeUInt32BE(body.length);
    ends.writeUInt32BE(crc32(named), 4);
    return Buffer.concat([ends.subarray(0, 4), named, ends.subarray(4)]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const image = () => path.join(data.dir, "holiday.png");
const saved = () => path.join(data.dir, "saved");
const folder = () => path.join(data.dir, "photos");

async function start() {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No port");
  running = await launch(data.dir, {
    UNMETERED_TEST_MODEL: `http://127.0.0.1:${address.port}/model ${FILE.length} ${SHA256}`,
    UNMETERED_TEST_ENGINE: ENGINE,
    UNMETERED_TEST_OPEN: image(),
    UNMETERED_TEST_SAVE: saved(),
    UNMETERED_TEST_FOLDER: folder(),
    UNMETERED_TEST_OUTPUT: path.join(data.dir, "results"),
  });
  return running.page;
}

/** Starts the app and opens an image. Its width decides what the engine does. */
async function open(width = 640, height = 480) {
  writeFileSync(image(), png(width, height));
  const page = await start();
  await page.getByRole("button", { name: "Choose images" }).click();
  await expect(
    page.getByText(`${width} × ${height}`, { exact: true }),
  ).toBeVisible();
  return page;
}
const enlarge = (page: Page) =>
  page.getByRole("main").getByRole("button", { name: /^Enlarge$/ });
const go = (page: Page, name: string) =>
  page.getByRole("navigation").getByRole("button", { name }).click();
const after = (page: Page) => page.getByRole("img", { name: "After" });
const work = () => {
  const dir = path.join(data.dir, "work");
  return existsSync(dir) ? readdirSync(dir) : [];
};
const loaded = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("img")].every(
      (i) => i.complete && i.naturalWidth > 0,
    ),
  );

test("an image is opened, enlarged, compared and saved", async () => {
  const page = await open();
  await expect(page.getByText(/Becomes 2560 × 1920/)).toBeVisible();
  await enlarge(page).click();
  await expect(after(page)).toBeVisible();
  await expect(page.getByRole("status").first()).toContainText("2560 × 1920");
  await expect.poll(() => loaded(page)).toBe(true);

  const line = page.getByRole("slider");
  await line.focus();
  await page.keyboard.press("End");
  await expect(line).toHaveAttribute("aria-valuenow", "100");
  await page.keyboard.press("Home");
  await expect(line).toHaveAttribute("aria-valuenow", "0");
  const box = await page.getByRole("group", { name: /Before/ }).boundingBox();
  if (!box) throw new Error("No image");
  await page.mouse.move(box.x + 2, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 20, { steps: 4 });
  await page.mouse.up();
  await expect(line).toHaveAttribute("aria-valuenow", /^(49|50|51)$/);

  await page.getByRole("button", { name: "100%" }).click();
  // The pieces in full size, on top of the small copy.
  await expect.poll(() => page.locator("main img").count()).toBeGreaterThan(2);
  await expect.poll(() => loaded(page)).toBe(true);
  await page.getByRole("button", { name: "Whole image" }).click();
  await expect(page.locator("main img")).toHaveCount(2);

  for (const format of [/^PNG/, /^JPEG/]) {
    await page.getByRole("button", { name: "Save image" }).click();
    await page.getByRole("menuitem", { name: format }).click();
    await expect(page.getByText("Image saved").last()).toBeVisible();
    expect(readFileSync(saved())).toEqual(readFileSync(image()));
  }
  await expect(page.getByText(/ · saved$/).first()).toBeVisible();
});

test("stopping keeps the image, and the choices survive a restart", async () => {
  let page = await open(13, 20);
  await page.getByRole("radio", { name: "2x" }).click();
  await enlarge(page).click();
  await expect(page.getByText(/left · /)).toBeVisible();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(enlarge(page)).toBeEnabled();
  await expect(after(page)).toHaveCount(0);
  expect(work()).toHaveLength(1);

  await running?.close();
  page = await start();
  // Copies of images are gone, choices are not.
  await expect(
    page.getByRole("button", { name: "Choose images" }),
  ).toBeVisible();
  expect(work()).toHaveLength(0);
  await page.getByRole("button", { name: "Choose images" }).click();
  await expect(page.getByRole("radio", { name: "2x" })).toBeChecked();
});

test("a graphics card that crashes is replaced by the processor", async () => {
  const page = await open(14, 20);
  await enlarge(page).click();
  await expect(after(page)).toBeVisible();
});

test("failures are explained and change nothing", async () => {
  const page = await open(15, 20);
  await enlarge(page).click();
  await expect(page.getByRole("alert")).toContainText("memory");
  await expect(enlarge(page)).toBeEnabled();

  writeFileSync(image(), "not an image");
  await page.getByRole("button", { name: "Choose images" }).click();
  await expect(page.getByText(/This file is damaged/).first()).toBeVisible();
  await expect(page.getByText("15 × 20", { exact: true })).toBeVisible();
});

test("another model is downloaded, used and deleted", async () => {
  const page = await open();
  await page.getByRole("radio", { name: "Photo" }).click();
  await page.getByRole("button", { name: "Get this model" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Models");
  const card = (name: string) =>
    page.getByRole("listitem").filter({
      has: page.getByRole("heading", { name, exact: true }),
    });
  await expect(card("Fast").getByRole("button")).toHaveCount(0);
  await expect(card("Fast")).toContainText("Comes with the app");
  await card("Photo")
    .getByRole("button", { name: /^Download/ })
    .click();
  await expect(page.getByText("Photo is installed").first()).toBeVisible();

  await go(page, "Enlarge");
  await enlarge(page).click();
  await expect(after(page)).toBeVisible();

  await go(page, "Models");
  await card("Photo").getByRole("button", { name: "Delete" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(
    card("Photo").getByRole("button", { name: /^Download/ }),
  ).toBeVisible();
});

/** Fills the folder that the app gets when it asks for one. */
function photos(widths: Record<string, number>) {
  mkdirSync(path.join(folder(), "trip"), { recursive: true });
  for (const [name, width] of Object.entries(widths))
    writeFileSync(path.join(folder(), name), png(width, 20));
}
const row = (page: Page, name: string) =>
  page.getByRole("region", { name: "Images" }).getByRole("listitem").filter({
    hasText: name,
  });

test("several images take the place of a single one, and back", async () => {
  photos({ "a.png": 16, "b.png": 16 });
  const page = await open();
  await page.getByRole("radio", { name: "2x" }).click();
  await enlarge(page).click();
  await expect(after(page)).toBeVisible();
  await page.getByRole("button", { name: "Choose folder" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("2 images");
  await expect(page.getByRole("radio", { name: "2x" })).toBeChecked();
  expect(work()).toHaveLength(0);
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByText("All 2 done")).toBeVisible();
  await page.getByRole("button", { name: "Start over" }).click();
  await page.getByRole("button", { name: "Choose images" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "holiday.png",
  );
});

test("a folder is worked through, and problems can be repaired", async () => {
  photos({ "a.png": 16, "trip/b.png": 16 });
  writeFileSync(path.join(folder(), "broken.png"), "not an image");
  writeFileSync(path.join(folder(), "notes.txt"), "text");
  const page = await start();
  await page.getByRole("button", { name: "Choose folder" }).click();
  await expect(
    page.getByText("Added 3 images. 1 other file was left out."),
  ).toBeVisible();
  await page.getByRole("radio", { name: "2x" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByText("2 of 3 done", { exact: true })).toBeVisible();
  await expect(row(page, "broken.png")).toContainText("damaged");
  expect(readdirSync(path.join(folder(), "Enlarged"))).toEqual(["a 2x.png"]);
  await row(page, "a.png")
    .getByRole("button", { name: /Open the folder/ })
    .click();

  await page.getByRole("radio", { name: "Failed (1)" }).click();
  await expect(page.locator("main li")).toHaveCount(1);
  photos({ "broken.png": 16 });
  await page.getByRole("button", { name: "Change" }).click();
  await expect(page.getByText(/results$/)).toBeVisible();
  await page.getByRole("radio", { name: "JPEG" }).click();
  await page.getByRole("button", { name: "Try failed again" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("All 3 done")).toBeVisible();
  const results = path.join(data.dir, "results", "photos");
  expect(readdirSync(results)).toEqual(["broken 2x.jpg"]);

  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Empty the list" }).click();
  await page.getByRole("button", { name: "Empty the list" }).click();
  await expect(
    page.getByText("Drop an image, many, or a folder"),
  ).toBeVisible();
  expect(readdirSync(results)).toHaveLength(1);
});

test("the queue pauses and goes on after a restart", async () => {
  photos({ "a.png": 16, "b.png": 13, "c.png": 16 }); // b never ends
  let page = await start();
  await page.getByRole("button", { name: "Choose folder" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByText(/Fake GPU/)).toBeVisible();
  await expect(page.getByText("1 of 3 finished")).toBeVisible();

  // More can be added while it works. A single one also joins the list.
  writeFileSync(image(), png(16, 20));
  await page.getByRole("button", { name: "Add images" }).click();
  await expect(page.getByText("1 of 4 finished")).toBeVisible();
  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByRole("button", { name: "Continue" })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText(/Fake GPU/)).toBeVisible();
  await running?.close();

  photos({ "b.png": 16 });
  page = await start();
  // Opens by itself, but does not start by itself.
  await expect(page.getByText("3 of 4 left")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("All 4 done")).toBeVisible();
  expect(readdirSync(path.join(folder(), "Enlarged"))).toEqual([
    "a 4x.png",
    "b 4x.png",
    "c 4x.png",
  ]);
});

test("the keyboard is enough, and its place is never lost", async () => {
  photos({ "a.png": 16, "b.png": 16, "c.png": 15 });
  writeFileSync(image(), png(640, 480));
  const page = await start();
  const main = page.getByRole("main");
  const press = async (name: string | RegExp, key = "Enter") => {
    await main.getByRole("button", { name }).focus();
    await page.keyboard.press(key);
  };
  const says = (text: string | RegExp) =>
    expect(main.getByRole("status").first()).toHaveText(text);
  const button = (name: string | RegExp) =>
    expect(main.getByRole("button", { name })).toBeFocused();

  await press("Choose images");
  await button(/^Enlarge$/);
  await says("holiday.png, 640 × 480, is open.");
  await page.keyboard.press("Enter");
  await button("Save image");
  await says("Done. The image is now 2560 × 1920.");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Image saved")).toBeVisible();
  await button("Save image");

  await press("Choose folder");
  await button("Start");
  await says("3 images in the list.");
  await press("Remove a.png from the list");
  await button("Remove b.png from the list");
  await press("Start");
  await says("1 of 2 done, 1 failed.");
  await button("Start over");
  await page.keyboard.press("Enter");
  await button("Choose images");
});

test("every page fits, in both themes and in a narrow window", async () => {
  const page = await open(1600, 1000);
  await enlarge(page).click();
  await expect(after(page)).toBeVisible();
  photos({ "a.png": 16, "trip/a.png": 16, "b.png": 15 });
  await page.getByRole("button", { name: "Choose folder" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByText("2 of 3 done", { exact: true })).toBeVisible();
  for (const theme of ["Light", "Dark"]) {
    await go(page, "Settings");
    await page.getByRole("radio", { name: theme }).click();
    for (const [size, width] of [
      ["wide", 1080],
      ["narrow", 480],
    ] as const) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width,
        height: 760,
        deviceScaleFactor: 1,
        mobile: false,
      });
      for (const name of ["Enlarge", "Models", "Settings"]) {
        await go(page, name);
        const extra = await page.evaluate(() => {
          const main = document.querySelector("main");
          return main ? main.scrollWidth - main.clientWidth : -1;
        });
        expect(extra, `${name} ${size}`).toBe(0);
        await expect.poll(() => loaded(page)).toBe(true);
        await page.screenshot({
          path: path.join(SHOTS, `${name}-${theme}-${size}.png`),
        });
      }
    }
  }
});
