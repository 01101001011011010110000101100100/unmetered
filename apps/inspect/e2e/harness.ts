/**
 * E2E harness: loads the production build (.output/chrome-mv3) as an unpacked
 * extension in Playwright's Chromium, serves fixture pages from 127.0.0.1 and
 * clicks the real toolbar action with CDP Extensions.triggerAction (which
 * grants activeTab like a user click). Non-local requests are blocked and
 * recorded so tests can assert the extension makes none.
 */
import { chromium, type BrowserContext, type Page } from "@playwright/test";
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
const PAGES = path.join(here, "pages");

export async function startServer() {
  const requests: string[] = [];
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    requests.push(url.pathname);
    if (url.pathname === "/og.png") {
      response.statusCode = 404;
      response.end();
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
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export interface Session {
  context: BrowserContext;
  extensionId: string;
  externalRequests: string[];
  /** Clicks the toolbar action for `page`. */
  clickAction(page: Page): Promise<void>;
  close(): Promise<void>;
}

export async function launch(
  options: {
    colorScheme?: "light" | "dark";
    /** Device pixel ratio, for store screenshots. Default 1. */
    scale?: number;
  } = {},
): Promise<Session> {
  if (!existsSync(path.join(EXTENSION_PATH, "manifest.json")))
    throw new Error(`Build first: ${EXTENSION_PATH} is missing.`);
  const userDataDir = mkdtempSync(
    path.join(os.tmpdir(), "unmetered-inspect-e2e-"),
  );
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    headless: true,
    colorScheme: options.colorScheme ?? "light",
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: options.scale ?? 1,
    acceptDownloads: true,
    args: [
      ...(options.scale
        ? [`--force-device-scale-factor=${options.scale}`]
        : []),
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      "--enable-unsafe-extension-debugging",
    ],
  });
  const externalRequests: string[] = [];
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (
      ["chrome-extension:", "blob:", "data:"].includes(url.protocol) ||
      url.hostname === "127.0.0.1"
    )
      return route.continue();
    externalRequests.push(url.href);
    return route.abort();
  });
  let worker = context.serviceWorkers()[0];
  if (!worker) worker = await context.waitForEvent("serviceworker");
  const extensionId = new URL(worker.url()).host;

  const clickAction = async (page: Page) => {
    await page.bringToFront();
    const session = await context.browser()!.newBrowserCDPSession();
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
  };

  return {
    context,
    extensionId,
    externalRequests,
    clickAction,
    close: async () => {
      await context.close();
      rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

// ---- Closed shadow root access through CDP ------------------------------
// Neither page scripts nor Playwright selectors can enter a closed shadow
// root, so tests read the pierced DOM tree from DevTools Protocol.

export interface DNode {
  backendNodeId: number;
  nodeType: number;
  nodeName: string;
  nodeValue: string;
  attributes?: string[];
  children?: DNode[];
  shadowRoots?: DNode[];
}

export function walk(
  node: DNode,
  visit: (node: DNode) => boolean | void,
): void {
  if (visit(node) === false) return;
  for (const child of [...(node.shadowRoots ?? []), ...(node.children ?? [])])
    walk(child, visit);
}

export function textOf(node: DNode): string {
  let text = "";
  walk(node, (n) => {
    if (n.nodeType === 3) text += n.nodeValue;
  });
  return text.replace(/\s+/g, " ").trim();
}

export function attr(node: DNode, name: string): string | undefined {
  const list = node.attributes ?? [];
  for (let i = 0; i < list.length; i += 2)
    if (list[i] === name) return list[i + 1];
  return undefined;
}

export class Shadow {
  constructor(private readonly page: Page) {}

  async host(): Promise<DNode | null> {
    const cdp = await this.page.context().newCDPSession(this.page);
    try {
      const { root } = (await cdp.send("DOM.getDocument", {
        depth: -1,
        pierce: true,
      })) as { root: DNode };
      let host: DNode | null = null;
      walk(root, (n) => {
        if (n.nodeName === "UNMETERED-INSPECT") {
          host = n;
          return false;
        }
      });
      return host;
    } finally {
      await cdp.detach();
    }
  }

  async find(predicate: (node: DNode) => boolean): Promise<DNode | null> {
    const host = await this.host();
    if (!host) return null;
    let found: DNode | null = null;
    walk(host, (n) => {
      if (!found && n.nodeType === 1 && predicate(n)) found = n;
    });
    return found;
  }

  /** Button (or other element) whose text or aria-label contains `text`. */
  async findByText(text: string, tag = "BUTTON"): Promise<DNode | null> {
    return this.find(
      (n) =>
        n.nodeName === tag &&
        (textOf(n).includes(text) ||
          (attr(n, "aria-label") ?? "").includes(text)),
    );
  }

  async text(): Promise<string> {
    const host = await this.host();
    return host ? textOf(host) : "";
  }

  async click(node: DNode): Promise<void> {
    const cdp = await this.page.context().newCDPSession(this.page);
    try {
      await cdp
        .send("DOM.scrollIntoViewIfNeeded", {
          backendNodeId: node.backendNodeId,
        })
        .catch(() => undefined);
      const { model } = (await cdp.send("DOM.getBoxModel", {
        backendNodeId: node.backendNodeId,
      })) as {
        model: { content: number[] };
      };
      const [x1, y1, , , x3, y3] = model.content;
      await this.page.mouse.click((x1 + x3) / 2, (y1 + y3) / 2);
    } finally {
      await cdp.detach();
    }
  }

  async clickText(text: string, tag = "BUTTON"): Promise<void> {
    const node = await this.findByText(text, tag);
    if (!node) throw new Error(`No ${tag} with text "${text}" in the panel`);
    await this.click(node);
  }

  /** Polls until the panel text contains `text`. */
  async waitForText(text: string, timeout = 10_000): Promise<void> {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if ((await this.text()).includes(text)) return;
      await this.page.waitForTimeout(100);
    }
    throw new Error(
      `Panel never showed "${text}". Panel text: ${(await this.text()).slice(0, 600)}`,
    );
  }
}
