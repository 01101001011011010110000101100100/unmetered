/**
 * Serves the Chrome Web Store demo pages (apps/<app>/release/store/demo) on a
 * fictional reserved `.example` host by fulfilling requests inside the
 * Playwright context, so the extension UI shows a realistic site name instead
 * of 127.0.0.1:port. Nothing leaves the machine. Maintainer tool; not part of
 * any extension bundle.
 */
import type { BrowserContext } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".css": "text/css",
};

export async function routeDemo(
  context: BrowserContext,
  host: string,
  root: string,
): Promise<string> {
  // Registered after the harness's catch-all route, so it takes precedence.
  await context.route(`http://${host}/**`, (route) => {
    const url = new URL(route.request().url());
    const rel = url.pathname === "/" ? "index.html" : url.pathname;
    const file = path.join(root, path.normalize(rel).replace(/^([/\\])+/, ""));
    const type = TYPES[path.extname(file)];
    if (!file.startsWith(root) || !type || !existsSync(file))
      return route.fulfill({ status: 404, body: "not found" });
    return route.fulfill({
      status: 200,
      contentType: type,
      body: readFileSync(file),
    });
  });
  return `http://${host}`;
}
