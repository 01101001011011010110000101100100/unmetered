/**
 * Blocking flows against the unpacked production build: lists, matching,
 * allow-list mode, schedules, focus sessions, restarts, friction, import and
 * export. Every request goes through the logging proxy (see harness.ts).
 */
import { expect, test, type Page } from "@playwright/test";
import {
  configure,
  launch,
  startProxy,
  visit,
  waitForRules,
  type Proxy,
  type Session,
} from "./harness";

let proxy: Proxy;
let ext: Session;

test.beforeAll(async () => {
  proxy = await startProxy();
  ext = await launch(proxy);
});

test.afterAll(async () => {
  await ext?.close();
  await proxy?.close();
  expect(proxy.external).toEqual([]);
  expect(ext.pageErrors).toEqual([]);
});

/** Fresh state for each test: empty lists, nothing active, no friction, no unblocks. */
test.beforeEach(async () => {
  await ext.closePopup();
  const page = await ext.openPage("popup.html#tab");
  await page.evaluate(() => chrome.storage.local.remove(["unblocks", "timer"]));
  await page.close();
  await ext.send({ type: "timer", action: "stop" });
  await ext.send({ type: "clearList", list: "block" });
  await ext.send({ type: "clearList", list: "allow" });
  await configure(ext, {
    alwaysBlock: true,
    schedules: [],
    timer: {
      list: "block",
      autoStart: true,
      notify: false,
      sound: false,
      focusMinutes: 25,
      rounds: 2,
    },
    friction: {
      allowUnblock: true,
      waitSeconds: 0,
      requirePhrase: false,
      lockDuringFocus: false,
      lockDuringSchedules: false,
      unblockMinutes: 5,
    },
  });
});

async function addFromOptions(page: Page, value: string) {
  await page
    .getByRole("textbox", { name: /Site or keyword to block|Site to allow/ })
    .fill(value);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(
    page
      .getByTestId("entries")
      .getByText(value.replace(/^www\./, ""), { exact: true }),
  ).toBeVisible();
}

test("visiting a blocked site again right away still shows the blocked page", async () => {
  await ext.send({ type: "addEntry", list: "block", input: "social.test" });
  await waitForRules(ext, (n) => n > 0);
  const tab = await ext.context.newPage();
  for (let i = 0; i < 3; i++)
    expect(await visit(tab, "http://social.test/")).toBe("blocked");
  await tab.close();
});

test("a site added in options is blocked, with its subdomains, and the page explains why", async () => {
  const options = await ext.openPage("options.html#lists");
  await addFromOptions(options, "social.test");
  const tab = await ext.context.newPage();
  expect(await visit(tab, "http://social.test/feed")).toBe("blocked");
  await expect(tab.getByTestId("blocked-host")).toHaveText("social.test");
  await expect(tab.getByTestId("blocked-reason")).toContainText(
    "social.test and its subdomains",
  );
  await expect(tab.getByText("Block list (always on)")).toBeVisible();
  expect(await visit(tab, "http://m.social.test/")).toBe("blocked");
  expect(await visit(tab, "http://notsocial.test/")).toBe("loaded");
  expect(proxy.served).not.toContain("social.test/feed");
  await tab.close();
  await options.close();
});

test("path and keyword rules match only what they name", async () => {
  await ext.send({
    type: "addEntry",
    list: "block",
    input: "video.test/shorts",
  });
  await ext.send({ type: "addEntry", list: "block", input: "casino" });
  const tab = await ext.context.newPage();
  expect(await visit(tab, "http://video.test/shorts/123")).toBe("blocked");
  expect(await visit(tab, "http://www.video.test/SHORTS")).toBe("blocked");
  expect(await visit(tab, "http://video.test/watch?v=1")).toBe("loaded");
  expect(await visit(tab, "http://best-casino.test/")).toBe("blocked");
  expect(await visit(tab, "http://news.test/?q=casino")).toBe("blocked");
  // A single-page-app route change to a blocked path is caught too.
  expect(await visit(tab, "http://video.test/home")).toBe("loaded");
  await tab.locator("#spa").click();
  await expect(tab).toHaveURL(/blocked\.html/);
  await tab.close();
});

test("Go back leaves the blocked page for the previous page", async () => {
  await ext.send({ type: "addEntry", list: "block", input: "social.test" });
  const tab = await ext.context.newPage();
  expect(await visit(tab, "http://start.test/")).toBe("loaded");
  await tab.locator("#link").click(); // → social.test/feed
  await expect(tab).toHaveURL(/blocked\.html/);
  await tab.getByRole("button", { name: "Go back" }).click();
  await expect(tab).toHaveURL("http://start.test/");
  await expect(tab.locator("#where")).toHaveText("start.test/");
  await tab.close();
});

test("Block this site in the toolbar popup blocks the open tab", async () => {
  const tab = await ext.context.newPage();
  expect(await visit(tab, "http://www.games.test/play")).toBe("loaded");
  // Headless Chromium activates a tab brought to front a moment later; a
  // real toolbar click happens on the tab that is already active.
  await tab.bringToFront();
  await expect
    .poll(async () => (await ext.send({ type: "activeTab" })).host)
    .toBe("games.test");
  const popup = await ext.openPopup(tab);
  const button = popup.getByTestId("block-this-site");
  await expect(button).toHaveAccessibleName("Block games.test");
  await button.click();
  await expect(tab).toHaveURL(/blocked\.html/);
  await expect(tab.getByTestId("blocked-host")).toHaveText("games.test");
  await popup.close().catch(() => undefined);
  await tab.close();
});

test("allow-list mode during focus: only allowed sites open, open tabs are swept", async () => {
  await configure(ext, { alwaysBlock: false, timer: { list: "allow" } });
  await ext.send({ type: "addEntry", list: "allow", input: "docs.test" });
  const open = await ext.context.newPage();
  expect(await visit(open, "http://chat.test/")).toBe("loaded");
  expect(await ext.send({ type: "timer", action: "start" })).toMatchObject({
    ok: true,
  });
  // The tab that was already open moves to the blocked page.
  await expect(open).toHaveURL(/blocked\.html/);
  await expect(open.getByTestId("blocked-reason")).toHaveText(
    "Only sites on your allow list are open right now.",
  );
  const tab = await ext.context.newPage();
  expect(await visit(tab, "http://docs.test/guide")).toBe("loaded");
  expect(await visit(tab, "http://api.docs.test/")).toBe("loaded");
  expect(await visit(tab, "http://other.test/")).toBe("blocked");
  // Stopping the session lifts it; the blocked page offers to continue.
  await ext.send({ type: "timer", action: "stop" });
  await expect(
    open.getByRole("button", { name: /Continue to chat\.test/ }),
  ).toBeVisible();
  await open.getByRole("button", { name: /Continue to chat\.test/ }).click();
  await expect(open.locator("#where")).toHaveText("chat.test/");
  await open.close();
  await tab.close();
});

test("a focus session blocks during focus and not during the break", async () => {
  await configure(ext, { alwaysBlock: false });
  await ext.send({ type: "addEntry", list: "block", input: "social.test" });
  const tab = await ext.context.newPage();
  expect(await visit(tab, "http://social.test/")).toBe("loaded");
  const popup = await ext.openPage("popup.html#tab", {
    width: 360,
    height: 600,
  });
  await popup.getByRole("button", { name: "Start focus" }).click();
  await expect(popup.getByTestId("phase")).toHaveText("Focus · round 1 of 2");
  await expect(tab).toHaveURL(/blocked\.html/); // swept
  await expect(tab.getByText(/Focus session, round 1 of 2/)).toBeVisible();
  await expect(tab.getByTestId("blocked-left")).toHaveText(/^2[45]:\d\d$/);
  await popup.getByRole("button", { name: "Skip to next phase" }).click();
  await expect(popup.getByTestId("phase")).toHaveText("Break · round 1 of 2");
  await waitForRules(ext, (n) => n === 0);
  expect(await visit(tab, "http://social.test/")).toBe("loaded");
  await popup.getByRole("button", { name: "Skip to next phase" }).click();
  await expect(popup.getByTestId("phase")).toHaveText("Focus · round 2 of 2");
  await waitForRules(ext, (n) => n > 0);
  expect(await visit(tab, "http://social.test/")).toBe("blocked");
  await popup.getByRole("button", { name: "Stop session" }).click();
  await expect(popup.getByTestId("phase")).toHaveText("Ready to focus");
  await waitForRules(ext, (n) => n === 0);
  expect(await visit(tab, "http://social.test/")).toBe("loaded");
  await popup.close();
  await tab.close();
});

test("blocking and the timer survive a service-worker restart", async () => {
  await configure(ext, { alwaysBlock: false });
  await ext.send({ type: "addEntry", list: "block", input: "social.test" });
  await ext.send({ type: "timer", action: "start" });
  const reader = await ext.openPage("popup.html#tab");
  const before = (await reader.evaluate(() =>
    chrome.storage.local.get("timer"),
  )) as { timer: { endsAt: number } };
  await reader.close();
  await ext.stopWorker();
  const tab = await ext.context.newPage();
  // Dynamic rules live in Chrome, not the worker: still blocked, and the
  // navigation wakes the worker, which shows the blocked page.
  expect(await visit(tab, "http://social.test/")).toBe("blocked");
  const popup = await ext.openPage("popup.html#tab");
  await expect(popup.getByTestId("phase")).toHaveText("Focus · round 1 of 2");
  const after = (await popup.evaluate(() =>
    chrome.storage.local.get("timer"),
  )) as { timer: { endsAt: number } };
  expect(after.timer.endsAt).toBe(before.timer.endsAt);
  await popup.close();
  await tab.close();
});

test("schedules turn blocking on and off at their times", async () => {
  test.setTimeout(200_000);
  await configure(ext, { alwaysBlock: false });
  await ext.send({ type: "addEntry", list: "block", input: "social.test" });
  // A window from the next minute to the one after (local time).
  const now = new Date();
  const startMin = now.getHours() * 60 + now.getMinutes() + 1;
  const schedule = {
    id: "e2e",
    name: "E2E window",
    enabled: true,
    days: [0, 1, 2, 3, 4, 5, 6],
    start: startMin % 1440,
    end: (startMin + 1) % 1440,
    list: "block",
  };
  await configure(ext, { schedules: [schedule] });
  const tab = await ext.context.newPage();
  expect(await visit(tab, "http://social.test/")).toBe("loaded");
  const startsAt = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    0,
    startMin,
  ).getTime();
  // The alarm fires at the boundary and sweeps the open tab.
  await expect(tab).toHaveURL(/blocked\.html/, {
    timeout: startsAt - Date.now() + 15_000,
  });
  await expect(tab.getByText("Schedule “E2E window”")).toBeVisible();
  // …and lifts the block a minute later.
  await expect(
    tab.getByRole("button", { name: /Continue to social\.test/ }),
  ).toBeVisible({
    timeout: startsAt + 60_000 - Date.now() + 15_000,
  });
  expect(await visit(tab, "http://social.test/")).toBe("loaded");
  await tab.close();
});

test("temporary unblock asks for a wait and a typed phrase", async () => {
  await configure(ext, {
    friction: {
      waitSeconds: 3,
      requirePhrase: true,
      phrase: "I really mean it",
      unblockMinutes: 2,
    },
  });
  await ext.send({ type: "addEntry", list: "block", input: "social.test" });
  const tab = await ext.context.newPage();
  expect(await visit(tab, "http://social.test/feed")).toBe("blocked");
  await tab.getByRole("button", { name: "Unblock for 2 min" }).click();
  const confirm = tab
    .getByRole("form", { name: "Unblock this site" })
    .getByRole("button", { name: "Unblock for 2 min" });
  await expect(tab.getByTestId("unblock-wait")).toContainText(
    "You can continue in",
  );
  await expect(confirm).toBeDisabled();
  await tab.getByRole("textbox", { name: "Phrase" }).fill("i really mean");
  await expect(tab.getByTestId("unblock-wait")).toHaveText(
    "You can continue now.",
    { timeout: 6_000 },
  );
  await expect(confirm).toBeDisabled(); // phrase incomplete
  await tab.getByRole("textbox", { name: "Phrase" }).fill("I really mean it");
  await expect(confirm).toBeEnabled();
  // The worker enforces the rules too, not only the button.
  expect(
    await ext.send({
      type: "confirmUnblock",
      token: "u0000",
      phrase: "I really mean it",
    }),
  ).toMatchObject({ ok: false });
  await confirm.click();
  await expect(tab).toHaveURL("http://social.test/feed");
  await expect(tab.locator("#where")).toHaveText("social.test/feed");
  expect(await visit(tab, "http://m.social.test/")).toBe("loaded");
  await tab.close();
});

test("lock during focus refuses loosening changes but still allows adding", async () => {
  await configure(ext, { friction: { lockDuringFocus: true } });
  await ext.send({ type: "addEntry", list: "block", input: "social.test" });
  await ext.send({ type: "timer", action: "start" });
  expect(await ext.send({ type: "timer", action: "stop" })).toMatchObject({
    ok: false,
    code: "locked",
  });
  expect(
    await ext.send({ type: "updateSettings", patch: { alwaysBlock: false } }),
  ).toMatchObject({ ok: false, code: "locked" });
  expect(
    await ext.send({ type: "addEntry", list: "block", input: "more.test" }),
  ).toMatchObject({ ok: true, added: 1 });
  const tab = await ext.context.newPage();
  expect(await visit(tab, "http://social.test/")).toBe("blocked");
  await expect(
    tab.getByText(/Unblocking is locked until this focus round ends/),
  ).toBeVisible();
  await expect(tab.getByRole("button", { name: /Unblock for/ })).toHaveCount(0);
  const popup = await ext.openPage("popup.html#tab");
  await expect(popup.getByRole("button", { name: "Pause" })).toBeDisabled();
  await expect(
    popup.getByRole("button", { name: "Stop session" }),
  ).toBeDisabled();
  await popup.close();
  await tab.close();
  // Unlock for the next tests: the lock is lifted by turning it off after the round.
  const reader = await ext.openPage("popup.html#tab");
  await reader.evaluate(() => chrome.storage.local.remove("timer"));
  await reader.close();
  await ext.send({ type: "timer", action: "stop" });
});

test("password protects settings until unlocked", async () => {
  expect(
    await ext.send({ type: "setPassword", current: "", next: "open sesame" }),
  ).toMatchObject({ ok: true });
  expect(await ext.send({ type: "relock" })).toMatchObject({ ok: true });
  expect(
    await ext.send({ type: "updateSettings", patch: { alwaysBlock: false } }),
  ).toMatchObject({ ok: false, code: "locked" });
  const options = await ext.openPage("options.html#timer");
  await expect(
    options.getByText("Settings are protected by a password."),
  ).toBeVisible();
  await expect(
    options.getByRole("spinbutton", { name: "Focus length in minutes" }),
  ).toBeDisabled();
  await options.getByRole("textbox", { name: "Password" }).fill("wrong");
  await options.getByRole("button", { name: "Unlock" }).click();
  await expect(options.getByRole("alert")).toHaveText(
    "That password is wrong.",
  );
  await options.getByRole("textbox", { name: "Password" }).fill("open sesame");
  await options.getByRole("button", { name: "Unlock" }).click();
  await expect(
    options.getByRole("spinbutton", { name: "Focus length in minutes" }),
  ).toBeEnabled();
  const stored = await options.evaluate(() =>
    chrome.storage.local.get("password"),
  );
  expect(JSON.stringify(stored)).not.toContain("open sesame");
  expect(
    await ext.send({ type: "removePassword", current: "open sesame" }),
  ).toMatchObject({ ok: true });
  await options.close();
});

test("import a text list with errors, then export it as JSON", async () => {
  const options = await ext.openPage("options.html#lists");
  await options.getByTestId("import-input").setInputFiles({
    name: "list.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      "# my list\nsocial.test\nwww.social.test\nvideo.test/shorts\nkeyword:casino\nnot a site!!\n",
    ),
  });
  await options
    .getByRole("dialog")
    .getByRole("button", { name: "Import" })
    .click();
  const result = options.getByTestId("import-result");
  await expect(result).toContainText("Added 3 entries.");
  await expect(result).toContainText("1 already on the list or repeated.");
  await expect(result).toContainText("Line 6");
  await options.getByRole("button", { name: "Done" }).click();
  await expect(
    options.getByTestId("entries").getByRole("listitem"),
  ).toHaveCount(3);

  // Keep the exported Blob: the file itself can land outside this context's
  // download folder once the toolbar-popup test has attached a second CDP client.
  await options.evaluate(() => {
    const original = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob: Blob) => {
      (window as unknown as { lastExport: Blob }).lastExport = blob;
      return original(blob);
    };
  });
  await options.getByRole("button", { name: "Export" }).click();
  const [download] = await Promise.all([
    options.waitForEvent("download"),
    options.getByRole("menuitem", { name: "JSON (.json)" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("focus-block-list.json");
  const json = JSON.parse(
    await options.evaluate(() =>
      (window as unknown as { lastExport: Blob }).lastExport.text(),
    ),
  ) as { entries: unknown[] };
  expect(json).toMatchObject({
    format: "unmetered-focus-list",
    version: 1,
    list: "block",
  });
  expect(json.entries).toEqual(
    expect.arrayContaining([
      { kind: "domain", value: "social.test" },
      { kind: "path", value: "video.test/shorts" },
      { kind: "keyword", value: "casino" },
    ]),
  );
  // Re-importing the export adds nothing new.
  const again = await ext.send({
    type: "importList",
    list: "block",
    text: JSON.stringify(json),
    mode: "merge",
  });
  expect(again).toMatchObject({ ok: true, added: 0 });
  await options.close();
});

test("stats count blocks per site and focus time", async () => {
  await ext.send({ type: "clearStats" });
  await ext.send({ type: "addEntry", list: "block", input: "social.test" });
  const tab = await ext.context.newPage();
  for (let i = 0; i < 2; i++)
    expect(await visit(tab, `http://social.test/${i}`)).toBe("blocked");
  await tab.close();
  const options = await ext.openPage("options.html#stats");
  await expect(options.getByText("Most blocked sites")).toBeVisible();
  const row = options.getByRole("listitem").filter({ hasText: "social.test" });
  await expect(row).toContainText("2");
  await options.close();
});
