import { chromium, type Page } from "@playwright/test";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

const EXE = path.resolve(
  import.meta.dirname,
  "../../../target/debug/unmetered-transcribe.exe",
);

/** A private folder for settings, logs and the WebView profile. */
export function dataDir() {
  const dir = mkdtempSync(path.join(tmpdir(), "unmetered-e2e-"));
  return {
    dir,
    /** WebView2 can hold files briefly after exit; keep trying for 10 s. */
    async remove() {
      for (let tries = 40; ; tries--) {
        try {
          return rmSync(dir, { recursive: true, force: true });
        } catch (e) {
          if (tries === 0) throw e;
          await new Promise((r) => setTimeout(r, 250));
        }
      }
    },
  };
}

async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  server.close();
  await once(server, "close");
  if (!address || typeof address === "string") throw new Error("No port");
  return address.port;
}

type Env = Record<string, string>;

export function start(
  dir: string,
  port?: number,
  env?: Env,
  args: string[] = [],
): ChildProcess {
  if (!existsSync(EXE))
    throw new Error(
      "Run `pnpm --filter @unmetered/transcribe e2e:build` first",
    );
  return spawn(EXE, args, {
    stdio: "ignore",
    env: {
      ...process.env,
      UNMETERED_TEST_DATA_DIR: dir,
      WEBVIEW2_USER_DATA_FOLDER: path.join(dir, "webview"),
      ...(port && { UNMETERED_TEST_DEBUG_PORT: String(port) }),
      ...env,
    },
  });
}

/** Ends the app together with its WebView2 processes, which hold files open. */
async function stop(app: ChildProcess) {
  if (app.exitCode !== null) return;
  const exited = once(app, "exit");
  spawnSync("taskkill", ["/PID", String(app.pid), "/T", "/F"]);
  await exited;
}

/** Starts the real desktop app and attaches to its window. */
export async function launch(dir: string, env?: Env) {
  const port = await freePort();
  const app = start(dir, port, env);
  const deadline = Date.now() + 30_000;
  for (;;) {
    if (app.exitCode !== null)
      throw new Error(
        "The app exited early. Close any running Unmetered Transcribe first.",
      );
    try {
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      // The dictation bar is a page too.
      const page: Page | undefined = browser
        .contexts()[0]
        ?.pages()
        .find((p) => !p.url().includes("overlay"));
      if (page) {
        await page.getByRole("navigation", { name: "Main" }).waitFor();
        // Keyboard tests must not depend on which desktop window is in front.
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
        return {
          app,
          page,
          async close() {
            await browser.close();
            await stop(app);
          },
        };
      }
      await browser.close();
    } catch (e) {
      if (Date.now() > deadline) {
        await stop(app);
        throw e;
      }
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}
