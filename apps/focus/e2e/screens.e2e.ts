/**
 * Browser restart persistence, plus screenshots of every screen in light and
 * dark themes (written to e2e/.results/shots for manual review).
 */
import { expect, test, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  configure,
  launch,
  shot,
  startProxy,
  visit,
  waitForRules,
  type Proxy,
} from "./harness";

let proxy: Proxy;

test.beforeAll(async () => {
  proxy = await startProxy();
});

test.afterAll(async () => {
  await proxy?.close();
  expect(proxy.external).toEqual([]);
});

test("blocking and a running focus session survive a full browser restart", async () => {
  const profile = mkdtempSync(
    path.join(os.tmpdir(), "unmetered-focus-restart-"),
  );
  try {
    let ext = await launch(proxy, { userDataDir: profile });
    await ext.send({ type: "addEntry", list: "block", input: "social.test" });
    await configure(ext, {
      alwaysBlock: false,
      timer: { list: "block", focusMinutes: 25 },
    });
    expect(await ext.send({ type: "timer", action: "start" })).toMatchObject({
      ok: true,
    });
    await waitForRules(ext, (n) => n > 0);
    await ext.close({ keepProfile: true });

    ext = await launch(proxy, { userDataDir: profile });
    const tab = await ext.context.newPage();
    expect(await visit(tab, "http://social.test/")).toBe("blocked");
    await expect(tab.getByText(/Focus/).first()).toBeVisible();
    const popup = await ext.openPage("popup.html#tab");
    await expect(popup.getByTestId("phase")).toContainText("Focus");
    await expect(popup.getByTestId("countdown")).toHaveText(/^2[0-4]:[0-5]\d$/);
    expect(ext.pageErrors).toEqual([]);
    await ext.close();
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});

for (const scheme of ["light", "dark"] as const) {
  test(`screenshots of every screen (${scheme})`, async () => {
    const ext = await launch(proxy, { colorScheme: scheme });
    test.info().setTimeout(180_000);
    try {
      const theme = async (page: Page) => {
        // The pages follow the system theme by default; make it explicit for the shot.
        await page.evaluate(
          (s) => localStorage.setItem("unmetered-theme", s),
          scheme,
        );
        await page.reload();
      };
      const name = (n: string) => `${scheme}-${n}`;

      // Popup, idle.
      const popup = await ext.openPage("popup.html#tab", {
        width: 360,
        height: 600,
      });
      await theme(popup);
      await expect(popup.getByTestId("countdown")).toBeVisible();
      await shot(popup, name("popup-idle"));

      // Some content for the other screens.
      for (const input of ["social.test", "video.test/shorts", "casino"])
        await ext.send({ type: "addEntry", list: "block", input });
      await ext.send({ type: "addEntry", list: "allow", input: "docs.test" });
      await configure(ext, {
        schedules: [
          {
            id: "work",
            name: "Work hours",
            days: [1, 2, 3, 4, 5],
            start: 540,
            end: 1020,
            list: "block",
            enabled: true,
          },
          {
            id: "eve",
            name: "Evenings",
            days: [0, 6],
            start: 1200,
            end: 1410,
            list: "allow",
            enabled: false,
          },
        ],
        friction: {
          allowUnblock: true,
          waitSeconds: 15,
          requirePhrase: true,
          lockDuringFocus: false,
          lockDuringSchedules: false,
          unblockMinutes: 5,
        },
      });
      const tab = await ext.context.newPage();
      for (let i = 0; i < 3; i++) await visit(tab, "http://social.test/");
      await visit(tab, "http://video.test/shorts");

      // Popup, running.
      await ext.send({ type: "timer", action: "start" });
      await popup.reload();
      await expect(popup.getByTestId("phase")).toContainText("Focus");
      await shot(popup, name("popup-running"));
      await popup.close();

      // Blocked page, then the unblock flow in its waiting state.
      expect(await visit(tab, "http://social.test/feed")).toBe("blocked");
      await theme(tab);
      await expect(tab.getByTestId("blocked-host")).toBeVisible();
      await shot(tab, name("blocked"));
      await tab.getByRole("button", { name: /Unblock for/ }).click();
      await expect(
        tab.getByRole("form", { name: "Unblock this site" }),
      ).toBeVisible();
      await shot(tab, name("blocked-unblock"));
      await tab.close();

      // Every options section, wide and narrow.
      const options = await ext.openPage("options.html#lists");
      await theme(options);
      for (const section of [
        "lists",
        "schedules",
        "timer",
        "friction",
        "stats",
        "settings",
      ]) {
        await options.goto(options.url().replace(/#.*$/, `#${section}`));
        await expect(
          options.getByRole("heading", { level: 2 }).first(),
        ).toBeVisible();
        await shot(options, name(`options-${section}`));
      }
      await options.setViewportSize({ width: 420, height: 860 });
      for (const section of ["lists", "schedules", "stats"]) {
        await options.goto(options.url().replace(/#.*$/, `#${section}`));
        await shot(options, name(`options-${section}-narrow`));
      }
      expect(ext.pageErrors).toEqual([]);
    } finally {
      await ext.close();
    }
  });
}
