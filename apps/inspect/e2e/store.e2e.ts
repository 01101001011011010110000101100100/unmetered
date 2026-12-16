/**
 * Raw captures of the real production build for the Chrome Web Store listing.
 * Skipped unless STORE_SHOTS=1:
 *   STORE_SHOTS=1 pnpm --filter @unmetered/inspect e2e -- store.e2e.ts
 * Output: release/store/raw/*.png (2x), composed by scripts/store/compose.ts.
 */
import { test, type Page } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { routeDemo } from "../../../scripts/store/serve";
import { attr, launch, Shadow } from "./harness";

const here = path.dirname(fileURLToPath(import.meta.url));
const STORE = path.resolve(here, "../release/store");
const RAW = path.join(STORE, "raw");

test.skip(!process.env.STORE_SHOTS, "Set STORE_SHOTS=1 to capture store art");
test.setTimeout(180_000);

async function center(page: Page, selector: string) {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`No box for ${selector}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

for (const scheme of ["dark", "light"] as const) {
  test(`store captures (${scheme})`, async () => {
    const session = await launch({ colorScheme: scheme, scale: 2 });
    const shot = (page: Page, name: string) =>
      page.screenshot({ path: path.join(RAW, `${name}-${scheme}.png`) });
    try {
      const origin = await routeDemo(
        session.context,
        "mossbay.example",
        path.join(STORE, "demo"),
      );
      const page = await session.context.newPage();
      await page.goto(`${origin}/`);
      await page.waitForLoadState("networkidle");
      await shot(page, "page");
      await session.clickAction(page);
      const shadow = new Shadow(page);
      await shadow.waitForText("Contrast issues");
      await page.waitForTimeout(500);
      await shot(page, "overview");

      // Hover, then select the primary button.
      const cta = await center(page, "#cta");
      await page.mouse.move(cta.x, cta.y);
      await page.waitForTimeout(300);
      await shot(page, "hover");
      await page.mouse.click(cta.x, cta.y);
      await shadow.waitForText("Shop the collection");
      await page.waitForTimeout(400);
      await shot(page, "element");

      // Alt+hover measures the distance to the headline.
      const title = await center(page, "#title");
      await page.keyboard.down("Alt");
      await page.mouse.move(title.x, title.y);
      await page.waitForTimeout(400);
      await shot(page, "measure");
      await page.keyboard.up("Alt");
      await page.mouse.move(cta.x, cta.y);

      await shadow.clickText("Tailwind");
      await shadow.waitForText("rounded");
      await page.waitForTimeout(300);
      await shot(page, "tailwind");

      await shadow.clickText("Show matched rules");
      await shadow.waitForText(".btn-primary:hover");
      await page.waitForTimeout(300);
      await shot(page, "rules");

      for (const [tab, wait, name] of [
        ["Colors", "#1f3d2b", "colors"],
        ["Type", "Georgia", "type"],
        ["Assets", "Download all", "assets"],
        ["Contrast", "Free carbon-neutral", "contrast"],
      ] as const) {
        await shadow.clickText(tab);
        await shadow.waitForText(wait);
        await page.mouse.move(1200, 785);
        await page.waitForTimeout(500);
        await shot(page, name);
      }

      await shadow.click(
        (await shadow.find(
          (n) =>
            n.nodeName === "BUTTON" && attr(n, "aria-label") === "Settings",
        ))!,
      );
      await shadow.waitForText("Color format");
      await page.waitForTimeout(300);
      await shot(page, "settings");
    } finally {
      await session.close();
    }
  });
}
