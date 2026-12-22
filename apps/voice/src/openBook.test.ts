import { DOMParser } from "linkedom";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { zip } from "../e2e/zip";
import { sectionsOf, type Line } from "./books/lines";
import { chapters, joinSections, minutes, unwrap } from "./books/text";
import { decodeText, readBook } from "./openBook";

const file = (data: string | Uint8Array) =>
  new File([typeof data === "string" ? data : new Uint8Array(data)], "book");

describe("text files", () => {
  it("reads the encodings that Windows programs write", () => {
    const utf8 = new TextEncoder().encode("\uFEFFCafé\r\nnow");
    expect(decodeText(utf8)).toBe("Café\nnow");
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0xe9, 0, 0x41, 0]))).toBe(
      "éA",
    );
    expect(decodeText(new Uint8Array([0xfe, 0xff, 0, 0xe9]))).toBe("é");
    expect(decodeText(new Uint8Array([0x43, 0xe9, 0x92]))).toBe("Cé’");
    expect(decodeText(new Uint8Array())).toBe("");
  });

  it("refuses other files", async () => {
    await expect(readBook(file(new Uint8Array([7, 0, 0, 1])))).rejects.toMatch(
      /cannot be read/,
    );
    await expect(readBook(file("PK\x03\x04 nothing"))).rejects.toMatch(
      /damaged/,
    );
    await expect(readBook(file("Hi"))).resolves.toEqual([
      { title: "", text: "Hi" },
    ]);
  });

  it("joins lines of a fixed length, but not poems", () => {
    const line = "It was a bright cold day in April, and the clocks were all";
    const prose = `${`${line}\n`.repeat(11)}well-\nknown.\n\nNext.`;
    const joined = unwrap(prose);
    expect(joined.split("\n")).toHaveLength(3);
    expect(joined).toContain("all It was");
    expect(joined).toContain("all well-known.");
    const poem = "A short line\n".repeat(20);
    expect(unwrap(poem)).toBe(poem);
  });

  it("finds chapters and not the table of contents", () => {
    const body = "Some words of the story. ".repeat(20);
    const found = chapters(
      `My book\n\nChapter 1\nChapter 2\n\nChapter 1\n\n${body}\n\nCHAPTER II. The End\n\n${body}`,
    );
    expect(found.map((s) => s.title)).toEqual([
      "Start",
      "Chapter 1",
      "CHAPTER II. The End",
    ]);
    expect(found[0]?.text).toBe(
      "My book\n\nChapter 1\nChapter 2".replace("\nChapter 2", "\n\nChapter 2"),
    );
    expect(chapters("Part of it.\nHi")).toHaveLength(1);
  });

  it("puts sections together and guesses their length", () => {
    const text = (text: string) => ({ title: "", text });
    expect(joinSections([text("He went"), text("home."), text("")])).toBe(
      "He went home.",
    );
    expect(joinSections([text("Done."), text("next")])).toBe("Done.\n\nnext");
    expect(minutes("a".repeat(8500))).toBe(10);
    expect(minutes("漢".repeat(850))).toBe(3);
  });
});

describe("EPUB", () => {
  // Like a browser, linkedom has one, but not for this type.
  beforeAll(() =>
    vi.stubGlobal(
      "DOMParser",
      class {
        parseFromString = (text: string) =>
          new DOMParser().parseFromString(text, "text/xml");
      },
    ),
  );

  const book = (more: Record<string, string> = {}) =>
    zip({
      mimetype: "application/epub+zip",
      "META-INF/container.xml":
        '<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>',
      "OPS/book.opf": `<package><manifest>
        <item id="nav" href="nav.xhtml" properties="nav"/>
        <item id="cover" href="cover.xhtml"/>
        <item id="a" href="text/one%201.xhtml"/>
        <item id="b" href="text/more.xhtml"/>
        <item id="c" href="text/rest.xhtml"/>
        </manifest><spine><itemref idref="cover"/><itemref idref="a"/>
        <itemref idref="b"/><itemref idref="c"/>
        <itemref idref="nav" linear="no"/></spine></package>`,
      "OPS/nav.xhtml": `<html><body><nav><ol>
        <li><a href="text/one%201.xhtml">One</a></li>
        <li><a href="text/more.xhtml#two">Two</a></li></ol></nav></body></html>`,
      "OPS/cover.xhtml": "<html><body><svg/></body></html>",
      "OPS/text/one 1.xhtml": `<html><head><title>No</title></head><body>
        <h1>One</h1><p>It <i>was</i>
        dark<a epub:type="noteref" href="#n">1</a>.</p><script>no()</script>
        <p>Very.</p></body></html>`,
      "OPS/text/more.xhtml":
        '<html><body><p>End of one.</p><div id="two"><p>Second &amp; last.</p></div></body></html>',
      "OPS/text/rest.xhtml": "<html><body><p>Goes on.</p></body></html>",
      ...more,
    });

  it("reads chapters in order", async () => {
    expect(await readBook(file(book()))).toEqual([
      { title: "One", text: "One\n\nIt was dark.\n\nVery.\n\nEnd of one." },
      { title: "Two", text: "Second & last.\n\nGoes on." },
    ]);
  });

  it("explains copy protection, but not scrambled fonts", async () => {
    const locked = (name: string) =>
      readBook(
        file(
          book({
            "META-INF/encryption.xml": `<encryption><CipherReference URI="${name}"/></encryption>`,
          }),
        ),
      );
    await expect(locked("OPS/text/more.xhtml")).rejects.toMatch(/protected/);
    await expect(locked("OPS/font.otf")).resolves.toHaveLength(2);
  });
});

describe("the lines of a PDF", () => {
  const line = (text: string, page: number, y: number, more = {}): Line => ({
    text,
    page,
    y,
    left: 50,
    right: 450,
    size: 10,
    ...more,
  });

  it("become paragraphs without page numbers and repeated titles", () => {
    const page = (n: number, ...texts: string[]) => [
      line("My Book", n, 800),
      ...texts.map((t, i) => line(t, n, 700 - i * 12)),
      line(`- ${n + 1} -`, n, 30),
    ];
    const lines = [
      ...page(0, "It was a won-", "derful day and", "nobody"),
      ...page(1, "knew why.", "Then"),
      ...page(2, "it ended."),
    ];
    const pages = sectionsOf(lines, []);
    expect(pages.map((p) => p.title)).toEqual(["Page 1", "Page 2", "Page 3"]);
    expect(joinSections(pages)).toBe(
      "It was a wonderful day and nobody knew why. Then it ended.",
    );
  });

  it("are divided by gaps, short lines, indents and chapters", () => {
    const lines = [
      line("First line", 0, 700),
      line("ends here.", 0, 688, { right: 200 }),
      line("Second one.", 0, 676),
      line("Third one.", 0, 664, { left: 65 }),
      line("goes on", 0, 652),
      line("Fourth", 0, 600),
      line("New chapter", 0, 400, { size: 20 }),
      line("with text", 0, 380),
    ];
    const marks = [
      { title: "B", page: 0, y: 420 },
      { title: "A", page: 0, y: Infinity },
    ];
    expect(sectionsOf(lines, marks)).toEqual([
      {
        title: "A",
        text: "First line ends here.\n\nSecond one.\n\nThird one. goes on\n\nFourth",
      },
      { title: "B", text: "New chapter\n\nwith text" },
    ]);
  });

  it("keep list items apart and sentences whole, whatever the spacing", () => {
    const lines = [
      line("The words go", 0, 700),
      line("on far below.", 0, 670),
      line("● One", 0, 658, { right: 90 }),
      line("● Two", 0, 646, { right: 90 }),
      line("1. Three", 0, 634, { right: 90 }),
      line("2. Four", 0, 622, { right: 90 }),
      line("Five", 0, 610),
      line("Six", 0, 598),
    ];
    expect(sectionsOf(lines, [])[0]?.text).toBe(
      "The words go on far below.\n\nOne\n\nTwo\n\n1. Three\n\n2. Four Five Six",
    );
  });
});
