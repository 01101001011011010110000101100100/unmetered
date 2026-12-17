import { expect, test, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { dataDir, launch } from "./harness";

// Every model is replaced by this file from a server on this PC, so the tests
// never use the internet.
const FILE = Buffer.alloc(4_000_000, "unmetered test model ");
const SHA256 = createHash("sha256").update(FILE).digest("hex");
const SHOTS = path.resolve(import.meta.dirname, ".results/screens");

let data: ReturnType<typeof dataDir>;
let running: Awaited<ReturnType<typeof launch>> | undefined;
let server: Server;
let ranges: (string | undefined)[];
/** Bytes to send before the reply stalls. */
let sendUntil: number;
let body: Buffer;

test.beforeEach(async () => {
  data = dataDir();
  ranges = [];
  sendUntil = Infinity;
  body = FILE;
  server = createServer((req, res) => {
    ranges.push(req.headers.range);
    const start = Number(/^bytes=(\d+)-$/.exec(req.headers.range ?? "")?.[1]);
    const from = start || 0;
    res.writeHead(start ? 206 : 200, {
      "Content-Length": body.length - from,
      ...(start && {
        "Content-Range": `bytes ${from}-${body.length - 1}/${body.length}`,
      }),
    });
    if (sendUntil >= body.length) res.end(body.subarray(from));
    else res.write(body.subarray(from, Math.max(from, sendUntil)));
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

async function openModels() {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No port");
  running = await launch(data.dir, {
    UNMETERED_TEST_MODEL: `http://127.0.0.1:${address.port}/model ${FILE.length} ${SHA256}`,
  });
  const { page } = running;
  await page.getByRole("button", { name: "Models", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Models");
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

test("a model is downloaded, kept after a restart and deleted", async () => {
  let page = await openModels();
  await expect(page.getByText("Recommended")).toHaveCount(1);
  // Three speech models and the speaker labels.
  await expect(page.getByRole("listitem")).toHaveCount(4);
  await button(page, "Fast", /^Download/).click();
  await expect(card(page, "Fast").getByText("Installed")).toBeVisible();
  await expect(page.getByText("Fast is installed")).toBeVisible();
  expect(files()).toEqual(["ggml-base.bin"]);
  expect(readFileSync(path.join(data.dir, "models", "ggml-base.bin"))).toEqual(
    FILE,
  );

  await running?.close();
  page = await openModels();
  await button(page, "Fast", "Delete").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Cancel" })
    .click();
  expect(files()).toHaveLength(1);
  await button(page, "Fast", "Delete").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(button(page, "Fast", /^Download/)).toBeVisible();
  expect(files()).toEqual([]);
  expect(ranges).toHaveLength(1);
});

test("progress is shown and cancelling leaves nothing behind", async () => {
  sendUntil = 2_000_000;
  const page = await openModels();
  await button(page, "Balanced", /^Download/).focus();
  await page.keyboard.press("Enter");
  const bar = card(page, "Balanced").getByRole("progressbar");
  await expect(bar).toHaveAttribute("aria-valuenow", "50");
  await expect(button(page, "Balanced", "Downloading")).toBeFocused();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.screenshot({
      path: `${SHOTS}/models-${colorScheme}.png`,
      animations: "disabled",
    });
  }

  await button(page, "Fast", /^Download/).click();
  await expect(page.getByText("Another model is still")).toBeVisible();

  await button(page, "Balanced", "Cancel").click();
  await expect(button(page, "Balanced", /^Download/)).toBeVisible();
  await expect(bar).toHaveCount(0);
  expect(files()).toEqual([]);
});

test("a download interrupted by closing the app can be resumed", async () => {
  sendUntil = 1_000_000;
  let page = await openModels();
  await button(page, "Fast", /^Download/).click();
  await expect(card(page, "Fast").getByRole("progressbar")).toHaveAttribute(
    "aria-valuenow",
    "25",
  );
  await running?.close();

  sendUntil = Infinity;
  page = await openModels();
  await expect(card(page, "Fast").getByText("1 MB of 4 MB")).toBeVisible();
  await button(page, "Fast", "Resume").click();
  await expect(card(page, "Fast").getByText("Installed")).toBeVisible();
  expect(ranges).toEqual([undefined, "bytes=1000000-"]);
});

test("a file that does not match is refused and explained", async () => {
  body = Buffer.alloc(FILE.length, "something else ");
  const page = await openModels();
  await button(page, "Maximum accuracy", /^Download/).click();
  await expect(card(page, "Maximum accuracy").getByRole("alert")).toContainText(
    "did not match",
  );
  expect(files()).toEqual([]);
  const log = readFileSync(path.join(data.dir, "logs/transcribe.log"), "utf8");
  expect(log).toContain("Mismatch");
  expect(log).not.toContain("127.0.0.1");
});

test("the page fits the smallest window", async () => {
  const page = await openModels();
  await page.setViewportSize({ width: 464, height: 380 });
  const overflow = await page.evaluate(() => {
    const main = document.querySelector("main");
    return main ? main.scrollWidth - main.clientWidth : -1;
  });
  await page.screenshot({ path: `${SHOTS}/models-narrow.png` });
  expect(overflow).toBe(0);
});
