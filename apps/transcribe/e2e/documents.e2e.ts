import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { dataDir, launch } from "./harness";

test("the privacy policy and the licences open from Settings", async () => {
  const data = dataDir();
  const opened = path.join(data.dir, "opened.txt");
  const run = await launch(data.dir, { UNMETERED_TEST_LINK: opened });
  try {
    await run.page.getByRole("button", { name: "Settings" }).click();
    for (const [button, text] of [
      ["Open the privacy policy", "Privacy policy"],
      ["Open the licences", "whisper.cpp"],
    ] as const) {
      await run.page.getByRole("button", { name: button }).click();
      await expect
        .poll(() => {
          try {
            const file = readFileSync(opened, "utf8");
            // Explorer would not open this form.
            return (
              !file.startsWith("\\\\?\\") &&
              readFileSync(file, "utf8").includes(text)
            );
          } catch {
            return false;
          }
        })
        .toBe(true);
    }
  } finally {
    await run.close();
    await data.remove();
  }
});
