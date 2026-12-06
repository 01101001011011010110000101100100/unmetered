import { describe, expect, it } from "vitest";
import {
  parseTheme,
  readTheme,
  saveTheme,
  THEME_KEY,
} from "@unmetered/ui/theme";

describe("theme preference", () => {
  it("defaults safely and accepts valid preferences", () => {
    expect(parseTheme(null)).toBe("system");
    expect(parseTheme("invalid")).toBe("system");
    expect(parseTheme("dark")).toBe("dark");
    expect(parseTheme("light")).toBe("light");
  });
  it("persists and reads a preference", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    };
    expect(saveTheme(storage, "dark")).toBe(true);
    expect(values.get(THEME_KEY)).toBe("dark");
    expect(readTheme(storage)).toBe("dark");
  });
  it("handles unavailable storage", () => {
    expect(
      readTheme({
        getItem: () => {
          throw new Error();
        },
      }),
    ).toBe("system");
    expect(
      saveTheme(
        {
          setItem: () => {
            throw new Error();
          },
        },
        "light",
      ),
    ).toBe(false);
  });
});
