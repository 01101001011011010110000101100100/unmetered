import { expect, test, type Page } from "@playwright/test";
import { once } from "node:events";
import { chmodSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { dataDir, launch, start } from "./harness";

const SHOTS = path.resolve(import.meta.dirname, ".results/screens");
let data: ReturnType<typeof dataDir>;
let running: Awaited<ReturnType<typeof launch>> | undefined;

const open = async () => (running = await launch(data.dir));
const settingsFile = () => path.join(data.dir, "settings.json");
const goSettings = (page: Page) =>
  page.getByRole("button", { name: "Settings" }).click();
const background = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor);

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${SHOTS}/${name}`, animations: "disabled" });

const LIGHT = "rgb(247, 248, 250)";
const DARK = "rgb(16, 18, 23)";

test.beforeEach(() => {
  data = dataDir();
});
test.afterEach(async () => {
  await running?.close();
  running = undefined;
  await data.remove();
});

test("works by keyboard", async () => {
  const { page } = await open();
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toHaveText("Transcribe");
  // The window is out of sight and never active, so it needs a click before it
  // gets keys. From the heading, go back to the first control and return.
  await heading.click();
  const stops = [
    page.getByRole("link", { name: "Support Unmetered Labs" }),
    page.getByRole("button", { name: "Transcribe" }),
    page.getByRole("button", { name: "Models", exact: true }),
    page.getByRole("button", { name: "Settings" }),
  ];
  for (const stop of [...stops].reverse()) {
    await page.keyboard.press("Shift+Tab");
    await expect(stop).toBeFocused();
  }
  for (const stop of stops.slice(1)) {
    await page.keyboard.press("Tab");
    await expect(stop).toBeFocused();
  }
  await page.keyboard.press("Enter");
  await expect(heading).toHaveText("Settings");
  // Focus moves into the new page, so the next stop is its first control.
  await page.keyboard.press("Tab");
  await expect(page.getByRole("radio", { name: "System" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Light" })).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.getByRole("radio", { name: "Light" })).toBeChecked();
});

test("loads without errors or outside requests", async () => {
  const { page } = await open();
  const problems: string[] = [];
  const hosts = new Set<string>();
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("request", (r) => hosts.add(new URL(r.url()).hostname));
  await page.reload();
  await goSettings(page);
  await expect(page.getByText("Version 1.0.0")).toBeVisible();
  expect(problems).toEqual([]);
  expect([...hosts].sort()).toEqual(["ipc.localhost", "tauri.localhost"]);
});

test("the theme applies at once and survives a restart", async () => {
  let { page } = await open();
  await goSettings(page);
  for (const [name, color] of [
    ["Light", LIGHT],
    ["Dark", DARK],
  ] as const) {
    await page.getByRole("radio", { name }).click();
    await expect(page.getByRole("radio", { name })).toBeChecked();
    await expect.poll(() => background(page)).toBe(color);
    await shot(page, `settings-${name}.png`);
    await page.getByRole("button", { name: "Transcribe" }).click();
    await shot(page, `home-${name}.png`);
    await goSettings(page);
  }
  expect(JSON.parse(readFileSync(settingsFile(), "utf8"))).toEqual({
    version: 1,
    theme: "dark",
    tier: null,
    language: null,
    gpu: true,
    microphone: null,
    dictation: false,
    shortcut: "Ctrl+Alt+KeyD",
    hold: false,
    live_words: true,
  });

  await running?.close();
  ({ page } = await open());
  expect(await background(page)).toBe(DARK);
  await goSettings(page);
  await expect(page.getByRole("radio", { name: "Dark" })).toBeChecked();
});

test("unreadable settings are kept as a backup and explained", async () => {
  writeFileSync(settingsFile(), "{ broken");
  const { page } = await open();
  await goSettings(page);
  await expect(page.getByText("kept as a backup")).toBeVisible();
  const backup = readdirSync(data.dir).find((f) => f.includes("unreadable"));
  expect(readFileSync(path.join(data.dir, backup ?? ""), "utf8")).toBe(
    "{ broken",
  );
  const log = readFileSync(path.join(data.dir, "logs/transcribe.log"), "utf8");
  expect(log).toContain("settings were unreadable");
  expect(log).not.toContain("broken");
});

test("a failed save is reported and the old theme stays", async () => {
  const { page } = await open();
  await goSettings(page);
  await page.getByRole("radio", { name: "Dark" }).click();
  await expect.poll(() => background(page)).toBe(DARK);
  // A read-only file makes the replace fail on Windows.
  chmodSync(settingsFile(), 0o444);
  await page.getByRole("radio", { name: "Light" }).click();
  await expect(page.getByText("could not be saved")).toBeVisible();
  expect(await background(page)).toBe(DARK);
  chmodSync(settingsFile(), 0o666);
});

test("a second launch hands over to the open window", async () => {
  const { app, page } = await open();
  const second = start(data.dir);
  const [code] = await once(second, "exit");
  expect(code).toBe(0);
  expect(app.exitCode).toBeNull();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("the page cannot call anything beyond the app's own commands", async () => {
  const { page } = await open();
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

test("fits the smallest window without sideways scrolling", async () => {
  const { page } = await open();
  await page.setViewportSize({ width: 464, height: 380 });
  await goSettings(page);
  const overflow = await page.evaluate(() => {
    const main = document.querySelector("main");
    return {
      page: document.documentElement.scrollWidth - innerWidth,
      main: main ? main.scrollWidth - main.clientWidth : -1,
    };
  });
  await shot(page, `settings-narrow.png`);
  expect(overflow.page).toBeLessThanOrEqual(0);
  expect(overflow.main).toBe(0);
});
