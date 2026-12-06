import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("popup entrypoint", () => {
  it("mounts the app using a local module", () => {
    const html = readFileSync(
      new URL("../entrypoints/popup/index.html", import.meta.url),
      "utf8",
    );
    expect(html).toContain('id="root"');
    expect(html).toContain('src="./main.tsx"');
  });
});
