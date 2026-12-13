/**
 * E2E harness: loads the production build (.output/chrome-mv3) as an unpacked
 * extension in Playwright's Chromium. Every request that is not to the
 * extension itself (or a blob:/data: URL) is blocked and recorded, so tests
 * can assert the app makes no network requests.
 */
import {
  chromium,
  expect,
  type BrowserContext,
  type Download,
  type Page,
} from "@playwright/test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const EXTENSION_PATH = process.env.UNMETERED_EXTENSION_PATH
  ? path.resolve(process.env.UNMETERED_EXTENSION_PATH)
  : path.resolve(here, "../.output/chrome-mv3");
export const SHOTS = path.resolve(here, ".results/shots");

export interface Session {
  context: BrowserContext;
  extensionId: string;
  appUrl: string;
  externalRequests: string[];
  pageErrors: string[];
  /** Opens the app page in a new tab and waits for the home screen. */
  open(route?: string): Promise<Page>;
  /** Clicks the toolbar action as a user would. */
  clickAction(page: Page): Promise<void>;
  close(): Promise<void>;
}

export async function launch(
  options: {
    colorScheme?: "light" | "dark";
    viewport?: { width: number; height: number };
  } = {},
): Promise<Session> {
  if (!existsSync(path.join(EXTENSION_PATH, "manifest.json")))
    throw new Error(`Build first: ${EXTENSION_PATH} is missing.`);
  const userDataDir = mkdtempSync(path.join(os.tmpdir(), "unmetered-pdf-e2e-"));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    headless: true,
    colorScheme: options.colorScheme ?? "light",
    viewport: options.viewport ?? { width: 1280, height: 860 },
    acceptDownloads: true,
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      "--enable-unsafe-extension-debugging",
    ],
  });
  const externalRequests: string[] = [];
  const pageErrors: string[] = [];
  const local = (url: string) => {
    if (url === "about:blank") return true;
    const { protocol } = new URL(url);
    return ["chrome-extension:", "blob:", "data:"].includes(protocol);
  };
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (local(url)) return route.continue();
    externalRequests.push(url);
    return route.abort();
  });
  context.on("request", (request) => {
    const url = request.url();
    if (!local(url) && !externalRequests.includes(url))
      externalRequests.push(url);
  });
  let worker = context.serviceWorkers()[0];
  if (!worker) worker = await context.waitForEvent("serviceworker");
  const extensionId = new URL(worker.url()).host;
  const appUrl = `chrome-extension://${extensionId}/app.html`;

  const watch = (page: Page) => {
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") pageErrors.push(message.text());
    });
  };
  context.on("page", watch);

  const open = async (route = "") => {
    const page = await context.newPage();
    await page.goto(`${appUrl}${route ? `#/${route}` : ""}`);
    await expect(page.getByText("Unmetered PDF").first()).toBeVisible();
    return page;
  };

  const clickAction = async (page: Page) => {
    await page.bringToFront();
    const session = await context.browser()!.newBrowserCDPSession();
    const { targetInfos } = (await session.send("Target.getTargets", {
      filter: [{ type: "tab" }],
    })) as { targetInfos: { targetId: string; url: string }[] };
    const target = targetInfos.find((info) => info.url === page.url());
    if (!target) throw new Error(`No tab target for ${page.url()}`);
    await session.send("Extensions.triggerAction", {
      id: extensionId,
      targetId: target.targetId,
    });
    await session.detach();
  };

  return {
    context,
    extensionId,
    appUrl,
    externalRequests,
    pageErrors,
    open,
    clickAction,
    close: async () => {
      await context.close();
      rmSync(userDataDir, { recursive: true, force: true });
    },
  };
}

export interface FixtureFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

export const pdfFile = (name: string, bytes: Uint8Array): FixtureFile => ({
  name,
  mimeType: "application/pdf",
  buffer: Buffer.from(bytes),
});

/** Sets files on the page's (first) visible file picker. */
export async function addFiles(page: Page, files: FixtureFile[]) {
  await page.getByTestId("file-input").first().setInputFiles(files);
}

/** Clicks Download on the result card and returns the saved bytes. */
export async function downloadResult(
  page: Page,
): Promise<{ name: string; bytes: Uint8Array }> {
  const result = page.getByTestId("result");
  await expect(result).toBeVisible({ timeout: 60_000 });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    result.getByRole("button", { name: "Download" }).click(),
  ]);
  return { name: download.suggestedFilename(), bytes: await bytesOf(download) };
}

async function bytesOf(download: Download) {
  const file = await download.path();
  return new Uint8Array(readFileSync(file));
}

/** Encodes a synthetic image in the browser (no committed fixtures). */
export async function makeImage(
  page: Page,
  options: {
    width: number;
    height: number;
    type: "image/png" | "image/jpeg";
    noise?: boolean;
    hue?: number;
  },
): Promise<Buffer> {
  const base64 = await page.evaluate(async (o) => {
    const canvas = new OffscreenCanvas(o.width, o.height);
    const ctx = canvas.getContext("2d")!;
    const gradient = ctx.createLinearGradient(0, 0, o.width, o.height);
    gradient.addColorStop(0, `hsl(${o.hue ?? 80} 70% 55%)`);
    gradient.addColorStop(1, `hsl(${(o.hue ?? 80) + 140} 60% 35%)`);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, o.width, o.height);
    if (o.noise) {
      const data = ctx.getImageData(0, 0, o.width, o.height);
      let seed = 7;
      for (let i = 0; i < data.data.length; i += 4) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        const n = (seed % 48) - 24;
        data.data[i] += n;
        data.data[i + 1] += n;
        data.data[i + 2] += n;
      }
      ctx.putImageData(data, 0, 0);
    }
    ctx.fillStyle = "#fff";
    ctx.font = `bold ${Math.round(o.height / 6)}px sans-serif`;
    ctx.fillText(`${o.width}×${o.height}`, o.width / 10, o.height / 2);
    const blob = await canvas.convertToBlob({ type: o.type, quality: 0.92 });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (const b of bytes) binary += String.fromCharCode(b);
    return btoa(binary);
  }, options);
  return Buffer.from(base64, "base64");
}

/** Reads a STORED (uncompressed) ZIP as written by the app. */
export function readStoredZip(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = new Map<string, Uint8Array>();
  let at = 0;
  while (at + 30 <= bytes.length && view.getUint32(at, true) === 0x04034b50) {
    const method = view.getUint16(at + 8, true);
    if (method !== 0) throw new Error("Expected a stored entry");
    const size = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const extraLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(
      bytes.subarray(at + 30, at + 30 + nameLength),
    );
    const start = at + 30 + nameLength + extraLength;
    entries.set(name, bytes.slice(start, start + size));
    at = start + size;
  }
  return entries;
}

/** Width and height from a PNG header. */
export function pngSize(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

export async function shot(page: Page, name: string) {
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}
