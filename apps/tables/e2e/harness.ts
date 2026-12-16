/**
 * E2E harness: loads the real production build (.output/chrome-mv3) as an
 * unpacked extension in Playwright's Chromium, serves synthetic fixture pages
 * from 127.0.0.1, and opens the real toolbar popup with
 * Extensions.triggerAction (which grants activeTab exactly like a click).
 */
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
/** Override with UNMETERED_EXTENSION_PATH to test an extracted release ZIP. */
export const EXTENSION_PATH = process.env.UNMETERED_EXTENSION_PATH
  ? path.resolve(process.env.UNMETERED_EXTENSION_PATH)
  : path.resolve(here, "../.output/chrome-mv3");
const PAGES = path.join(here, "pages");

/** Builds a large table page on the server (no client script needed). */
export function largeTableHtml(rows: number, cols: number, cell = ""): string {
  const head = Array.from(
    { length: cols },
    (_, c) => `<th>Col ${c + 1}</th>`,
  ).join("");
  const parts: string[] = [
    `<!doctype html><html><head><meta charset="utf-8"><title>Large ${rows}x${cols}</title></head><body><h1>Large table</h1><table id="big"><thead><tr>${head}</tr></thead><tbody>`,
  ];
  for (let r = 0; r < rows; r++) {
    let row = "<tr>";
    for (let c = 0; c < cols; c++)
      row += `<td>r${r + 1}c${c + 1}${cell ? ` ${cell}` : ""}</td>`;
    parts.push(row + "</tr>");
  }
  parts.push("</tbody></table></body></html>");
  return parts.join("");
}

export interface FixtureServer {
  origin: string;
  /** Requests received, for auditing. */
  requests: string[];
  close(): Promise<void>;
}

export function tempProfile(): { dir: string; remove(): void } {
  const dir = mkdtempSync(path.join(os.tmpdir(), "unmetered-e2e-"));
  return {
    dir,
    remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }),
  };
}

export async function startServer(): Promise<FixtureServer> {
  const requests: string[] = [];
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    requests.push(`${request.method} ${url.pathname}${url.search}`);
    if (url.pathname === "/large") {
      const rows = Math.min(
        200_000,
        Number(url.searchParams.get("rows")) || 1000,
      );
      const cols = Math.min(500, Number(url.searchParams.get("cols")) || 10);
      const size = Math.min(20_000, Number(url.searchParams.get("cell")) || 0);
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(largeTableHtml(rows, cols, size ? "x".repeat(size) : ""));
      return;
    }
    const file = path.join(
      PAGES,
      path.normalize(url.pathname).replace(/^([/\\])+/, ""),
    );
    if (
      !file.startsWith(PAGES) ||
      !existsSync(file) ||
      !file.endsWith(".html")
    ) {
      response.statusCode = 404;
      response.end("not found");
      return;
    }
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(readFileSync(file));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

export interface ExtensionSession {
  context: BrowserContext;
  extensionId: string;
  /** Opens the real popup for `page` and returns it. */
  openPopup(page: Page): Promise<Page>;
  workspace(hash?: string): Promise<Page>;
  /** Hosts other than 127.0.0.1 that any page in the context tried to reach. */
  externalRequests: string[];
  /**
   * Opens the real popup and drives it over a single raw CDP session attached
   * to the popup target only. Unlike openPopup, it never re-attaches Playwright
   * to the page under test (re-attachment re-applies emulation and forces a
   * full-page restyle), so it is used for timing measurements.
   */
  openPopupLean(page: Page): Promise<LeanPopup>;
  close(): Promise<void>;
}

/**
 * Clicks a popup button that closes the popup, for example by opening a tab.
 * The popup can be gone before Playwright finishes the click; only that error
 * is ignored. Callers must check what the click did.
 */
export async function clickAndClosePopup(button: Locator): Promise<void> {
  try {
    await button.click();
  } catch (error) {
    if (!/Target page, context or browser has been closed/.test(String(error)))
      throw error;
  }
}

export async function launchExtension(
  options: {
    colorScheme?: "light" | "dark";
    userDataDir?: string;
    /** Public sites a test may load as the page under test (opt-in runs only). */
    allowHosts?: string[];
    /** Device pixel ratio, for store screenshots. Default 1. */
    scale?: number;
  } = {},
): Promise<ExtensionSession> {
  if (!existsSync(path.join(EXTENSION_PATH, "manifest.json")))
    throw new Error(`Build the extension first: ${EXTENSION_PATH} is missing.`);
  const ownsProfile = !options.userDataDir;
  const userDataDir =
    options.userDataDir ??
    mkdtempSync(path.join(os.tmpdir(), "unmetered-e2e-"));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    headless: true,
    colorScheme: options.colorScheme ?? "dark",
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: options.scale ?? 1,
    acceptDownloads: true,
    downloadsPath: mkdtempSync(path.join(os.tmpdir(), "unmetered-dl-")),
    args: [
      "--remote-debugging-port=0",
      // The popup is not emulated by Playwright; force its pixel ratio too.
      ...(options.scale
        ? [
            `--force-device-scale-factor=${options.scale}`,
            // A desktop-sized virtual screen, so the popup gets its full size.
            `--screen-info={0,0 3840x2160}`,
          ]
        : []),
      "--enable-unsafe-extension-debugging",
      // Test profile only: Chromium's download scan cannot reach its service
      // here (all non-local traffic is blocked), which leaves files pending.
      "--safebrowsing-disable-download-protection",
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
    ],
  });
  const externalRequests: string[] = [];
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (
      url.protocol === "chrome-extension:" ||
      url.protocol === "blob:" ||
      url.protocol === "data:" ||
      url.hostname === "127.0.0.1"
    )
      return route.continue();
    const request = route.request();
    let fromExtension = !!request.serviceWorker();
    try {
      fromExtension ||= request.frame().url().startsWith("chrome-extension:");
    } catch {
      // Requests without a frame (workers, favicons): attribute them to the
      // extension unless they target an allowed page host.
      fromExtension = !options.allowHosts?.includes(url.hostname);
    }
    if (options.allowHosts && !fromExtension) {
      // Opt-in public-page runs: the page may load its own host; its other
      // third-party requests are blocked but are not the extension's.
      if (options.allowHosts.includes(url.hostname)) return route.continue();
      return route.abort();
    }
    externalRequests.push(url.href);
    return route.abort();
  });
  let worker = context.serviceWorkers()[0];
  if (!worker) worker = await context.waitForEvent("serviceworker");
  const extensionId = new URL(worker.url()).host;

  // A second CDP client sees the popup page, which Playwright's persistent
  // context does not surface as a page event.
  const portLine = readFileSync(
    path.join(userDataDir, "DevToolsActivePort"),
    "utf8",
  ).split("\n")[0];
  let remote: Browser | undefined;
  const connect = async () =>
    (remote ??= await chromium.connectOverCDP(
      `http://127.0.0.1:${portLine.trim()}`,
    ));

  const openPopup = async (page: Page): Promise<Page> => {
    await page.bringToFront();
    const browserSession = await context.browser()!.newBrowserCDPSession();
    const { targetInfos } = (await browserSession.send("Target.getTargets", {
      filter: [{ type: "tab" }],
    })) as { targetInfos: { targetId: string; url: string }[] };
    const target = targetInfos.find((info) => info.url === page.url());
    if (!target) throw new Error(`No tab target for ${page.url()}`);
    const popupUrl = `chrome-extension://${extensionId}/popup.html`;
    // Only one popup exists at a time, as with a real toolbar click.
    if (remote)
      for (const c of remote.contexts())
        for (const p of c.pages())
          if (p.url().startsWith(popupUrl))
            await p.close().catch(() => undefined);
    await browserSession.send("Extensions.triggerAction", {
      id: extensionId,
      targetId: target.targetId,
    });
    await browserSession.detach();
    // Connect after the popup exists: an earlier connection does not reliably
    // attach to popup targets created later.
    await remote?.close().catch(() => undefined);
    remote = undefined;
    for (let i = 0; i < 50; i++) {
      const browser = await connect();
      for (const c of browser.contexts())
        for (const p of c.pages())
          if (p.url().startsWith(popupUrl)) {
            await p.waitForLoadState("domcontentloaded");
            return p;
          }
      await browser.close().catch(() => undefined);
      remote = undefined;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error("The popup did not open");
  };

  const openPopupLean = async (page: Page): Promise<LeanPopup> => {
    await page.bringToFront();
    const session = await context.browser()!.newBrowserCDPSession();
    const tabs = (await session.send("Target.getTargets", {
      filter: [{ type: "tab" }],
    })) as {
      targetInfos: { targetId: string; url: string }[];
    };
    const tab = tabs.targetInfos.find((info) => info.url === page.url());
    if (!tab) throw new Error(`No tab target for ${page.url()}`);
    const popupUrl = `chrome-extension://${extensionId}/popup.html`;
    await session.send("Extensions.triggerAction", {
      id: extensionId,
      targetId: tab.targetId,
    });
    let targetId = "";
    for (let i = 0; i < 100 && !targetId; i++) {
      const { targetInfos } = (await session.send("Target.getTargets")) as {
        targetInfos: { targetId: string; url: string; type: string }[];
      };
      targetId =
        targetInfos.find((info) => info.url.startsWith(popupUrl))?.targetId ??
        "";
      if (!targetId) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (!targetId) throw new Error("The popup did not open");
    const { sessionId } = (await session.send("Target.attachToTarget", {
      targetId,
      flatten: false,
    })) as { sessionId: string };
    let nextId = 1;
    const pending = new Map<
      number,
      (value: {
        result?: { result?: { value?: unknown } };
        error?: unknown;
      }) => void
    >();
    session.on(
      "Target.receivedMessageFromTarget",
      (event: { sessionId: string; message: string }) => {
        if (event.sessionId !== sessionId) return;
        const message = JSON.parse(event.message) as { id?: number };
        if (message.id && pending.has(message.id)) {
          pending.get(message.id)!(message as never);
          pending.delete(message.id);
        }
      },
    );
    const evaluate = async <T>(expression: string): Promise<T> => {
      const id = nextId++;
      const reply = new Promise<{
        result?: { result?: { value?: unknown } };
        error?: unknown;
      }>((resolve) => pending.set(id, resolve));
      await session.send("Target.sendMessageToTarget", {
        sessionId,
        message: JSON.stringify({
          id,
          method: "Runtime.evaluate",
          params: { expression, returnByValue: true, awaitPromise: true },
        }),
      });
      const result = await reply;
      if (result.error) throw new Error(JSON.stringify(result.error));
      return result.result?.result?.value as T;
    };
    return {
      evaluate,
      async waitFor(expression, timeoutMs = 60_000) {
        const end = Date.now() + timeoutMs;
        while (Date.now() < end) {
          const value = await evaluate<unknown>(expression).catch(
            () => undefined,
          );
          if (value) return value;
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        throw new Error(`Timed out waiting for: ${expression}`);
      },
      close: () => session.detach().catch(() => undefined),
    };
  };

  const workspace = async (hash = "") => {
    const page = await context.newPage();
    await page.goto(
      `chrome-extension://${extensionId}/workspace.html${hash ? `#${hash}` : ""}`,
    );
    return page;
  };

  return {
    context,
    extensionId,
    openPopup,
    workspace,
    externalRequests,
    openPopupLean,
    close: async () => {
      await remote?.close().catch(() => undefined);
      await context.close();
      if (ownsProfile)
        rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

export interface LeanPopup {
  evaluate<T>(expression: string): Promise<T>;
  /** Polls an expression in the popup until it is truthy; returns its value. */
  waitFor(expression: string, timeoutMs?: number): Promise<unknown>;
  close(): Promise<void>;
}

interface DomNode {
  nodeId: number;
  backendNodeId: number;
  nodeName: string;
  nodeValue?: string;
  attributes?: string[];
  children?: DomNode[];
  shadowRoots?: DomNode[];
}

function textOf(node: DomNode): string {
  if (node.nodeName === "#text") return node.nodeValue ?? "";
  if (node.nodeName === "STYLE" || node.nodeName === "SCRIPT") return "";
  return [...(node.children ?? []), ...(node.shadowRoots ?? [])]
    .map(textOf)
    .join(" ");
}

/**
 * Text and buttons inside the extension's closed-shadow overlay, read through
 * CDP (pierce: true). Page scripts cannot reach this UI; tests can.
 */
export async function overlay(page: Page) {
  const session = await page.context().newCDPSession(page);
  const snapshot = async () => {
    const { root } = (await session.send("DOM.getDocument", {
      depth: -1,
      pierce: true,
    })) as { root: DomNode };
    const hosts: DomNode[] = [];
    const walk = (node: DomNode) => {
      if (
        node.shadowRoots?.length &&
        node.attributes?.includes("data-unmetered")
      )
        hosts.push(node);
      for (const child of [
        ...(node.children ?? []),
        ...(node.shadowRoots ?? []),
      ])
        walk(child);
    };
    walk(root);
    return hosts;
  };
  const findButton = async (
    label: string | RegExp,
  ): Promise<DomNode | undefined> => {
    const matches = (text: string) =>
      typeof label === "string"
        ? text.trim() === label
        : label.test(text.trim());
    for (const host of await snapshot()) {
      const stack = [...(host.shadowRoots ?? [])];
      while (stack.length) {
        const node = stack.pop()!;
        if (node.nodeName === "BUTTON") {
          const attrs = node.attributes ?? [];
          const aria = attrs[attrs.indexOf("aria-label") + 1];
          if (
            matches(textOf(node)) ||
            (attrs.includes("aria-label") && matches(aria))
          )
            return node;
        }
        stack.push(...(node.children ?? []), ...(node.shadowRoots ?? []));
      }
    }
    return undefined;
  };
  return {
    async text(): Promise<string> {
      return (await snapshot())
        .map((host) => (host.shadowRoots ?? []).map(textOf).join(" "))
        .join(" ")
        .replace(/\s+/g, " ");
    },
    async waitForText(pattern: RegExp, timeout = 20_000): Promise<string> {
      const end = Date.now() + timeout;
      for (;;) {
        const text = await this.text();
        if (pattern.test(text)) return text;
        if (Date.now() > end)
          throw new Error(
            `Overlay text did not match ${pattern}: ${text.slice(0, 400)}`,
          );
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    },
    async click(label: string | RegExp, timeout = 15_000): Promise<void> {
      const end = Date.now() + timeout;
      for (;;) {
        const node = await findButton(label);
        if (node) {
          const { model } = (await session.send("DOM.getBoxModel", {
            backendNodeId: node.backendNodeId,
          })) as {
            model: { content: number[] };
          };
          const [x1, y1, , , x3, y3] = model.content;
          await page.mouse.click((x1 + x3) / 2, (y1 + y3) / 2);
          return;
        }
        if (Date.now() > end)
          throw new Error(
            `Overlay button ${label} not found: ${(await this.text()).slice(0, 300)}`,
          );
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    },
    async setInput(label: string, value: string): Promise<void> {
      for (const host of await snapshot()) {
        const stack = [...(host.shadowRoots ?? [])];
        while (stack.length) {
          const node = stack.pop()!;
          const attrs = node.attributes ?? [];
          if (
            node.nodeName === "INPUT" &&
            attrs[attrs.indexOf("aria-label") + 1] === label
          ) {
            const { object } = (await session.send("DOM.resolveNode", {
              backendNodeId: node.backendNodeId,
            })) as {
              object: { objectId: string };
            };
            await session.send("Runtime.callFunctionOn", {
              objectId: object.objectId,
              functionDeclaration: `function(v){this.value=v;this.dispatchEvent(new Event("input",{bubbles:true}));this.dispatchEvent(new Event("change",{bubbles:true}));}`,
              arguments: [{ value }],
            });
            return;
          }
          stack.push(...(node.children ?? []), ...(node.shadowRoots ?? []));
        }
      }
      throw new Error(`Overlay input ${label} not found`);
    },
    detach: () => session.detach(),
  };
}
