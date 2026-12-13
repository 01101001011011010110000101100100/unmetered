/**
 * E2E harness: loads the production build (.output/chrome-mv3) as an unpacked
 * extension in Playwright's Chromium.
 *
 * All browser traffic goes through a local HTTP proxy (--proxy-server), which
 * serves fixture pages for any *.test host on the default port, so URLs look
 * real (http://social.test/shorts) and path rules match as they would on the
 * web. The proxy logs every request; anything not for a *.test host is
 * refused and recorded, so tests can assert that nothing left the machine.
 * HTTPS (CONNECT) is refused and recorded too.
 */
import {
  chromium,
  expect,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const EXTENSION_PATH = process.env.UNMETERED_EXTENSION_PATH
  ? path.resolve(process.env.UNMETERED_EXTENSION_PATH)
  : path.resolve(here, "../.output/chrome-mv3");
export const SHOTS = path.resolve(here, ".results/shots");

export interface Proxy {
  port: number;
  /** "host/path" of every fixture request served. */
  served: string[];
  /** Requests for anything that is not a *.test fixture host. */
  external: string[];
  close(): Promise<void>;
}

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function fixturePage(host: string, pathname: string) {
  const title = escapeHtml(`${host}${pathname}`);
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>body{font:15px system-ui;margin:40px;background:#fafafa;color:#222}</style></head>
<body><h1 id="where">${title}</h1>
<p>Fixture page served by the E2E proxy.</p>
<button id="spa" onclick="history.pushState({}, '', '/shorts/spa')">Go to /shorts/spa without reloading</button>
<p><a id="link" href="http://social.test/feed">social.test/feed</a></p>
</body></html>`;
}

export async function startProxy(): Promise<Proxy> {
  const served: string[] = [];
  const external: string[] = [];
  const server = http.createServer((req, res) => {
    let url: URL;
    try {
      url = new URL(req.url ?? "/", `http://${req.headers.host ?? "unknown"}`);
    } catch {
      res.statusCode = 400;
      return res.end();
    }
    if (!url.hostname.endsWith(".test")) {
      external.push(url.href);
      res.statusCode = 502;
      return res.end("blocked by the test proxy");
    }
    served.push(`${url.hostname}${url.pathname}`);
    if (url.pathname === "/favicon.ico") {
      res.statusCode = 404;
      return res.end();
    }
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.setHeader("cache-control", "no-store");
    res.end(fixturePage(url.hostname, url.pathname));
  });
  server.on("connect", (req, socket) => {
    external.push(`CONNECT ${req.url}`);
    socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    port,
    served,
    external,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export interface Session {
  context: BrowserContext;
  extensionId: string;
  userDataDir: string;
  pageErrors: string[];
  url(page: string): string;
  /** Opens an extension page (options.html#lists, popup.html) in a tab. */
  openPage(
    file: string,
    viewport?: { width: number; height: number },
  ): Promise<Page>;
  /** Opens the real toolbar popup for `page` and returns it. */
  openPopup(page: Page): Promise<Page>;
  /** Closes the popup's CDP client (call when done with the popup). */
  closePopup(): Promise<void>;
  /** Sends a request to the service worker from an extension page. */
  send(message: unknown): Promise<Record<string, unknown>>;
  /** Stops the extension's service worker, as Chrome does when it is idle. */
  stopWorker(): Promise<void>;
  close(options?: { keepProfile?: boolean }): Promise<void>;
}

export async function launch(
  proxy: Proxy,
  options: { colorScheme?: "light" | "dark"; userDataDir?: string } = {},
): Promise<Session> {
  if (!existsSync(path.join(EXTENSION_PATH, "manifest.json")))
    throw new Error(`Build first: ${EXTENSION_PATH} is missing.`);
  const userDataDir =
    options.userDataDir ??
    mkdtempSync(path.join(os.tmpdir(), "unmetered-focus-e2e-"));
  const downloadsPath = mkdtempSync(
    path.join(os.tmpdir(), "unmetered-focus-downloads-"),
  );
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    headless: true,
    colorScheme: options.colorScheme ?? "light",
    viewport: { width: 1280, height: 860 },
    acceptDownloads: true,
    downloadsPath,
    args: [
      "--remote-debugging-port=0",
      "--enable-unsafe-extension-debugging",
      `--proxy-server=http://127.0.0.1:${proxy.port}`,
      // Send loopback through the proxy too, so nothing bypasses the log.
      "--proxy-bypass-list=<-loopback>",
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
    ],
  });
  const pageErrors: string[] = [];
  const watch = (page: Page) => {
    page.on("pageerror", (error) =>
      pageErrors.push(`${page.url()}: ${error.message}`),
    );
    page.on("console", (message) => {
      // Chrome logs the blocked navigation itself; that is expected.
      if (
        message.type() === "error" &&
        !/ERR_BLOCKED_BY_CLIENT|status of 404/.test(message.text())
      )
        pageErrors.push(`${page.url()}: ${message.text()}`);
    });
  };
  context.on("page", watch);

  let worker = context.serviceWorkers()[0];
  if (!worker) worker = await context.waitForEvent("serviceworker");
  const extensionId = new URL(worker.url()).host;
  const base = `chrome-extension://${extensionId}/`;
  const url = (file: string) => `${base}${file}`;

  const openPage = async (
    file: string,
    viewport?: { width: number; height: number },
  ) => {
    const page = await context.newPage();
    if (viewport) await page.setViewportSize(viewport);
    await page.goto(url(file));
    return page;
  };

  let messenger: Page | null = null;
  const send = async (message: unknown) => {
    if (!messenger || messenger.isClosed())
      messenger = await openPage("popup.html#tab");
    return (await messenger.evaluate(
      (m) => chrome.runtime.sendMessage(m),
      message,
    )) as Record<string, unknown>;
  };

  const cdp = () => context.browser()!.newBrowserCDPSession();

  // A second CDP client sees the popup, which the persistent context does not surface.
  const portLine = readFileSync(
    path.join(userDataDir, "DevToolsActivePort"),
    "utf8",
  ).split("\n")[0]!;
  let remote: Browser | undefined;
  /** Drops the popup's CDP client and hands Chrome's download folder back to this context. */
  const closePopup = async () => {
    if (!remote) return;
    await remote.close().catch(() => undefined);
    remote = undefined;
    const restore = await cdp();
    await restore.send("Browser.setDownloadBehavior", {
      behavior: "allowAndName",
      downloadPath: downloadsPath,
      eventsEnabled: true,
    });
    await restore.detach();
  };
  const openPopup = async (page: Page): Promise<Page> => {
    await page.bringToFront();
    const session = await cdp();
    const { targetInfos } = (await session.send("Target.getTargets", {
      filter: [{ type: "tab" }],
    })) as {
      targetInfos: { targetId: string; url: string }[];
    };
    const target = targetInfos.find((info) => info.url === page.url());
    if (!target) throw new Error(`No tab target for ${page.url()}`);
    await session.send("Extensions.triggerAction", {
      id: extensionId,
      targetId: target.targetId,
    });
    await session.detach();
    await remote?.close().catch(() => undefined);
    remote = undefined;
    for (let i = 0; i < 50; i++) {
      remote = await chromium.connectOverCDP(
        `http://127.0.0.1:${portLine.trim()}`,
      );
      for (const c of remote.contexts())
        for (const p of c.pages())
          if (p.url() === url("popup.html")) {
            await p.waitForLoadState("domcontentloaded");
            watch(p);
            return p;
          }
      await remote.close().catch(() => undefined);
      remote = undefined;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error("The popup did not open");
  };

  const stopWorker = async () => {
    // DevTools' ServiceWorker.stopWorker, run from one of the extension's own
    // pages, stops the worker the way Chrome does after 30 seconds idle. Its
    // globals are gone; the next event or message starts it again.
    const page = await openPage("popup.html#tab");
    const session = await context.newCDPSession(page);
    const status = new Map<string, string>();
    let stopped!: () => void;
    const done = new Promise<void>((resolve) => (stopped = resolve));
    session.on("ServiceWorker.workerVersionUpdated", (event) => {
      for (const v of event.versions as {
        versionId: string;
        runningStatus: string;
        scriptURL: string;
      }[]) {
        if (!v.scriptURL.startsWith(base)) continue;
        if (
          status.get(v.versionId) === "stopping" &&
          v.runningStatus === "stopped"
        )
          stopped();
        status.set(v.versionId, v.runningStatus);
      }
    });
    await session.send("ServiceWorker.enable");
    await expect
      .poll(() => [...status.values()].includes("running"))
      .toBe(true);
    for (const [versionId, state] of status)
      if (state === "running")
        await session.send("ServiceWorker.stopWorker", { versionId });
    await done;
    await session.detach();
    await page.close();
  };

  return {
    context,
    extensionId,
    userDataDir,
    pageErrors,
    url,
    openPage,
    openPopup,
    closePopup,
    send,
    stopWorker,
    close: async ({ keepProfile = false } = {}) => {
      await remote?.close().catch(() => undefined);
      await context.close();
      if (!keepProfile)
        rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

/** Navigates to a fixture URL; resolves to "blocked" or "loaded". */
export async function visit(
  page: Page,
  target: string,
): Promise<"blocked" | "loaded"> {
  // Start from a neutral page, so an earlier blocked page is never mistaken for this one.
  await page.goto("about:blank");
  await page.goto(target).catch(() => undefined); // a blocked navigation throws
  await expect
    .poll(() => page.url(), { timeout: 10_000 })
    .toMatch(/blocked\.html|^http:\/\//);
  if (page.url().includes("blocked.html")) {
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    return "blocked";
  }
  // The first commit may be the error page before our redirect lands.
  await page.waitForTimeout(400);
  if (page.url().includes("blocked.html")) return "blocked";
  await expect(page.locator("#where")).toBeVisible();
  return "loaded";
}

/** Waits until the worker has installed `count` blocking rules (after a change). */
export async function waitForRules(
  session: Session,
  count: (n: number) => boolean,
) {
  await expect
    .poll(async () => {
      const page = await session.openPage("popup.html#tab");
      const rules = await page.evaluate(() =>
        chrome.declarativeNetRequest.getDynamicRules(),
      );
      await page.close();
      return count(rules.length);
    })
    .toBe(true);
}

export async function shot(page: Page, name: string) {
  await page.waitForTimeout(300);
  await page.screenshot({
    path: path.join(SHOTS, `${name}.png`),
    fullPage: false,
  });
}

/** Resets settings to defaults with the given overrides (through the worker, as the UI does). */
export async function configure(
  session: Session,
  patch: Record<string, unknown>,
) {
  const result = await session.send({ type: "updateSettings", patch });
  expect(result).toMatchObject({ ok: true });
}
