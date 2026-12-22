import type { Section } from "./text";
import { Zip } from "./zip";

/**
 * The chapters of an EPUB in reading order. Rejects with a message for the
 * user. Pages are only parsed, so nothing in them is run or loaded.
 */
export async function readEpub(
  bytes: Uint8Array<ArrayBuffer>,
): Promise<Section[]> {
  let zip: Zip;
  let sections: Section[];
  try {
    zip = new Zip(bytes);
    const container = parse((await zip.text("META-INF/container.xml")) ?? "");
    const root = all(container, "rootfile")[0]?.getAttribute("full-path");
    const book = root && (await zip.text(root));
    if (!root || !book) throw new Error("No book inside");
    const locked = await lockedFiles(zip);
    const pages = spine(parse(book), root);
    if (pages.some(({ name }) => locked.has(name))) throw COPY_PROTECTED;
    const titles = await contents(zip, parse(book), root);
    sections = [];
    for (const { name } of pages) {
      const page = await zip.text(name);
      if (page) collect(parse(page), titles.get(name), sections);
    }
  } catch (e) {
    throw e === COPY_PROTECTED ? e : "This book is damaged or not an EPUB.";
  }
  const found = sections
    .map(({ title, text }) => ({ title, text: tidy(text) }))
    .filter((s) => s.text);
  if (!found.length) throw "This book has no text to read.";
  return found.map((s, i) => ({ ...s, title: s.title || `Section ${i + 1}` }));
}

const COPY_PROTECTED =
  "This book is copy-protected, so other apps cannot read it.";

function parse(text: string): Document {
  const parser = new DOMParser();
  const doc = parser.parseFromString(text, "application/xhtml+xml");
  // Some books are not valid, but browsers can read them.
  return all(doc, "parsererror").length
    ? parser.parseFromString(text, "text/html")
    : doc;
}

const nameOf = (e: Element) => e.localName.split(":").pop()?.toLowerCase();

/** Finds elements whatever their namespace is called. */
const all = (from: Document | Element, name: string) =>
  [...from.querySelectorAll("*")].filter((e) => nameOf(e) === name);

/** The name of a file inside the archive, and the place in it. */
function resolve(href: string, from: string) {
  const url = new URL(href, `http://book/${from}`);
  return {
    name: decodeURIComponent(url.pathname.slice(1)),
    id: decodeURIComponent(url.hash.slice(1)),
  };
}

/** Fonts are often scrambled, but then the text is not. */
async function lockedFiles(zip: Zip): Promise<Set<string>> {
  const list = await zip.text("META-INF/encryption.xml");
  const files = list ? all(parse(list), "cipherreference") : [];
  return new Set(
    files.map((f) => decodeURIComponent(f.getAttribute("URI") ?? "")),
  );
}

function items(book: Document) {
  return new Map(
    all(book, "item").map((item) => [item.getAttribute("id") ?? "", item]),
  );
}

function spine(book: Document, root: string) {
  const files = items(book);
  return all(book, "itemref").flatMap((ref) => {
    const item = files.get(ref.getAttribute("idref") ?? "");
    const href = item?.getAttribute("href");
    return href && ref.getAttribute("linear") !== "no"
      ? [resolve(href, root)]
      : [];
  });
}

/** Titles by file and place in it. The place "" is the start of the file. */
type Titles = Map<string, Map<string, string>>;

async function contents(
  zip: Zip,
  book: Document,
  root: string,
): Promise<Titles> {
  const titles: Titles = new Map();
  const files = [...items(book).values()];
  const find = (test: (item: Element) => boolean) => {
    const href = files.find(test)?.getAttribute("href");
    return href ? resolve(href, root).name : undefined;
  };
  const add = (
    href: string | null | undefined,
    from: string,
    title: string,
  ) => {
    if (!href || !title) return;
    const { name, id } = resolve(href, from);
    const places = titles.get(name) ?? new Map<string, string>();
    if (!places.has(id)) places.set(id, title);
    titles.set(name, places);
  };
  const nav = find((i) =>
    (i.getAttribute("properties") ?? "").split(/\s+/).includes("nav"),
  );
  const navPage = nav && (await zip.text(nav));
  if (nav && navPage) {
    const lists = all(parse(navPage), "nav");
    const toc =
      lists.find((n) => n.getAttribute("epub:type") === "toc") ?? lists[0];
    for (const a of toc ? all(toc, "a") : [])
      add(a.getAttribute("href"), nav, tidy(a.textContent ?? ""));
  }
  if (titles.size) return titles;
  const ncx = find(
    (i) => i.getAttribute("media-type") === "application/x-dtbncx+xml",
  );
  const ncxPage = ncx && (await zip.text(ncx));
  if (ncx && ncxPage)
    for (const point of all(parse(ncxPage), "navpoint")) {
      const label = all(point, "text")[0]?.textContent ?? "";
      add(all(point, "content")[0]?.getAttribute("src"), ncx, tidy(label));
    }
  return titles;
}

const SKIPPED = new Set([
  "script",
  "style",
  "head",
  "nav",
  "svg",
  "math",
  "rt",
]);
const INLINE = new Set(
  "a abbr b bdi bdo cite code dfn em font i ins kbd mark q ruby s samp small span strong sub sup time tt u var wbr".split(
    " ",
  ),
);

/** Adds the text of a page to the sections. */
function collect(
  page: Document,
  titles: Map<string, string> | undefined,
  sections: Section[],
) {
  const begin = (title: string) => sections.push({ title, text: "" });
  const write = (text: string) => {
    const last = sections.at(-1);
    if (last) last.text += text;
  };
  const start = titles?.get("");
  if (start !== undefined) begin(start);
  // A page without a title of its own goes on with the chapter before it.
  else if (!sections.length) begin("");
  else write("\n\n");

  const visit = (node: Node) => {
    if (node.nodeType === 3 || node.nodeType === 4)
      return write((node.textContent ?? "").replace(/\s+/g, " "));
    if (node.nodeType !== 1) return;
    const element = node as Element;
    const name = nameOf(element) ?? "";
    const type = element.getAttribute("epub:type") ?? "";
    // The numbers of footnotes would be read in the middle of a sentence.
    if (SKIPPED.has(name) || /\b(noteref|pagebreak)\b/.test(type)) return;
    const title = titles?.get(element.getAttribute("id") || "?");
    if (title !== undefined) begin(title);
    if (name === "br") return write("\n");
    const block = !INLINE.has(name);
    if (block) write("\n\n");
    for (const child of element.childNodes) visit(child);
    if (block) write("\n\n");
  };
  const body = all(page, "body")[0] ?? page.documentElement;
  for (const child of body.childNodes) visit(child);
}

const tidy = (text: string) =>
  text
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
