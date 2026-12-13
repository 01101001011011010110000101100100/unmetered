import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  attr,
  launch,
  Shadow,
  startServer,
  textOf,
  type Session,
} from "./harness";

const here = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = path.join(here, ".results", "shots");

let server: Awaited<ReturnType<typeof startServer>>;
test.beforeAll(async () => {
  server = await startServer();
});
test.afterAll(async () => {
  await server.close();
});

async function center(page: Page, selector: string) {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`No box for ${selector}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function open(session: Session) {
  const page = await session.context.newPage();
  await page.goto(`${server.origin}/design.html`);
  await session.clickAction(page);
  const shadow = new Shadow(page);
  await shadow.waitForText("Contrast issues");
  return { page, shadow };
}

for (const scheme of ["light", "dark"] as const) {
  test(`full inspection flow (${scheme})`, async () => {
    const session = await launch({ colorScheme: scheme });
    try {
      const { page, shadow } = await open(session);
      await page.screenshot({
        path: path.join(SHOTS, `overview-${scheme}.png`),
      });

      // Hover shows the element label in the overlay.
      const cta = await center(page, "#cta");
      await page.mouse.move(cta.x, cta.y);
      await expect
        .poll(async () =>
          textOf(
            (await shadow.find((n) => attr(n, "class") === "ov-tip-name"))!,
          ),
        )
        .toContain("button#cta.btn");
      await page.screenshot({ path: path.join(SHOTS, `hover-${scheme}.png`) });

      // Clicking selects without triggering the page's own handler.
      await page.mouse.click(cta.x, cta.y);
      await shadow.waitForText("Get started");
      expect(
        await page.evaluate(() => document.body.dataset.clicked),
      ).toBeUndefined();
      const text = await shadow.text();
      // Resting styles: the glass layer keeps the page's :hover rule inactive.
      expect(text).toContain("background-color: #2563eb;");
      expect(text).toContain("cursor: pointer;");
      expect(text).not.toContain("crosshair");
      expect(text).toContain("Box model");
      expect(text).toContain("Contrast");
      await page.screenshot({
        path: path.join(SHOTS, `element-${scheme}.png`),
      });

      // Tailwind output.
      await shadow.clickText("Tailwind");
      await shadow.waitForText("rounded-lg");

      // Matched rules and :hover state rules from the page's stylesheet.
      await shadow.clickText("Show matched rules");
      await shadow.waitForText(".btn:hover");
      expect(await shadow.text()).toContain(":focus-visible");

      // Alt+hover measures distance from the selection.
      const title = await center(page, "#title");
      await page.keyboard.down("Alt");
      await page.mouse.move(title.x, title.y);
      await expect
        .poll(
          async () =>
            !!(await shadow.find((n) => attr(n, "class") === "ov-line-tag")),
        )
        .toBe(true);
      await page.keyboard.up("Alt");

      // Colors tab and palette export.
      await shadow.clickText("Colors");
      await shadow.waitForText("#2563eb");
      await page.screenshot({ path: path.join(SHOTS, `colors-${scheme}.png`) });
      await shadow.clickText("Export");
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        shadow.clickText("CSS variables"),
      ]);
      const css = readFileSync((await download.path())!, "utf8");
      expect(css).toContain(":root {");
      expect(css).toMatch(/--[a-z0-9-]+: #2563eb;/);

      // Typography.
      await shadow.clickText("Type");
      await shadow.waitForText("Georgia");
      expect(await shadow.text()).toContain("Arial");
      await page.screenshot({ path: path.join(SHOTS, `type-${scheme}.png`) });

      // Assets: inline SVG, image, CSS background, favicon.
      await shadow.clickText("Assets");
      await shadow.waitForText("Download all");
      const assetsText = await shadow.text();
      expect(assetsText).toMatch(/SVG\s*\d/);
      expect(assetsText).toMatch(/Images\s*\d/);
      expect(assetsText).toMatch(/Backgrounds\s*\d/);
      expect(assetsText).toMatch(/Icons\s*\d/);
      await page.screenshot({ path: path.join(SHOTS, `assets-${scheme}.png`) });

      // Contrast finds the light gray paragraph.
      await shadow.clickText("Contrast");
      await shadow.waitForText("This light gray text fails contrast");
      await page.screenshot({
        path: path.join(SHOTS, `contrast-${scheme}.png`),
      });

      // Locate steps through instances on the page.
      const locate = await shadow.find(
        (n) =>
          n.nodeName === "BUTTON" &&
          (attr(n, "aria-label") ?? "").startsWith("Locate on page"),
      );
      expect(locate).not.toBeNull();
      await shadow.click(locate!);
      await shadow.waitForText("1 of");

      // Settings view.
      await shadow.click(
        (await shadow.find(
          (n) =>
            n.nodeName === "BUTTON" && attr(n, "aria-label") === "Settings",
        ))!,
      );
      await shadow.waitForText("Color format");
      await page.screenshot({
        path: path.join(SHOTS, `settings-${scheme}.png`),
      });

      // Escape stops inspecting; the page works normally again.
      await page.mouse.move(10, 300);
      await page.keyboard.press("Escape");
      await shadow.waitForText("Every feature free");
      await page.mouse.click(cta.x, cta.y);
      expect(await page.evaluate(() => document.body.dataset.clicked)).toBe(
        "yes",
      );

      // A second toolbar click removes everything.
      await session.clickAction(page);
      await expect.poll(async () => await new Shadow(page).host()).toBeNull();

      expect(session.externalRequests).toEqual([]);
    } finally {
      await session.close();
    }
  });
}

test("minimize, reopen and page CSP does not block styles", async () => {
  const session = await launch();
  try {
    const page = await session.context.newPage();
    // Strict CSP: no inline styles or scripts for the page itself.
    await page.route(`${server.origin}/csp.html`, (route) =>
      route.fulfill({
        status: 200,
        headers: {
          "content-type": "text/html",
          "content-security-policy":
            "default-src 'self'; style-src 'self'; script-src 'self'",
        },
        body: '<!doctype html><title>CSP</title><h1 id="t" style="color:red">Strict page</h1><p>Body text</p>',
      }),
    );
    await page.goto(`${server.origin}/csp.html`);
    await session.clickAction(page);
    const shadow = new Shadow(page);
    await shadow.waitForText("Contrast issues");
    // The panel is styled: its computed width comes from the adopted sheet.
    const host = await shadow.host();
    expect(host).not.toBeNull();
    expect(await shadow.find((n) => n.nodeName === "ASIDE")).toBeTruthy();
    const cdp = await page.context().newCDPSession(page);
    const asideBox = async () => {
      const node = await shadow.find((n) => n.nodeName === "ASIDE");
      const { model } = (await cdp.send("DOM.getBoxModel", {
        backendNodeId: node!.backendNodeId,
      })) as { model: { width: number; height: number } };
      return model;
    };
    const viewportHeight = await page.evaluate(() => innerHeight);
    // top/bottom insets come only from the adopted stylesheet.
    expect(await asideBox()).toMatchObject({
      width: 460,
      height: viewportHeight - 16,
    });
    await page.screenshot({ path: path.join(SHOTS, "csp-page.png") });

    // Drag the inner edge 100px toward the page: the panel widens.
    const handle = await shadow.find(
      (n) => attr(n, "aria-label") === "Resize panel",
    );
    const { model: handleBox } = (await cdp.send("DOM.getBoxModel", {
      backendNodeId: handle!.backendNodeId,
    })) as { model: { content: number[] } };
    const hx = (handleBox.content[0] + handleBox.content[2]) / 2;
    const hy = (handleBox.content[1] + handleBox.content[5]) / 2;
    await page.mouse.move(hx, hy);
    await page.mouse.down();
    await page.mouse.move(hx - 50, hy, { steps: 4 });
    await page.mouse.move(hx - 100, hy, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await asideBox()).width).toBe(560);

    await shadow.click(
      (await shadow.find(
        (n) =>
          n.nodeName === "BUTTON" && attr(n, "aria-label") === "Minimize panel",
      ))!,
    );
    await expect
      .poll(async () => !!(await shadow.find((n) => n.nodeName === "ASIDE")))
      .toBe(false);
    await shadow.click(
      (await shadow.find(
        (n) =>
          n.nodeName === "BUTTON" && attr(n, "aria-label") === "Expand panel",
      ))!,
    );
    await shadow.waitForText("Overview");
    // The width was saved and survives remounting the panel.
    expect((await asideBox()).width).toBe(560);
    await cdp.detach();
    expect(session.externalRequests).toEqual([]);
  } finally {
    await session.close();
  }
});
