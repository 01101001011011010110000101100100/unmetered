/** A chapter or page of a book. */
export interface Section {
  title: string;
  text: string;
}

/** Reading aloud takes about a minute for this many letters. */
const PER_MINUTE = 850;

/** How long a text will take, in minutes. Chinese or Japanese take longer. */
export function minutes(text: string): number {
  const wide = text.match(/[\u2e80-\u9fff\uac00-\ud7af]/g)?.length ?? 0;
  return (text.length + wide * 2) / PER_MINUTE;
}

const isWide = (char: string | undefined) => !!char && char >= "\u2e80";

/** Puts a word or sentence together that went over the end of a line. */
export function joinLines(
  a: string,
  b: string,
  hyphens: "remove" | "keep",
): string {
  if (a.endsWith("\u00ad")) return a.slice(0, -1) + b;
  if (/\p{L}[-\u2010]$/u.test(a) && /^\p{L}/u.test(b))
    return hyphens === "remove" && /^\p{Ll}/u.test(b)
      ? a.slice(0, -1) + b
      : a + b;
  return isWide(a.at(-1)) && isWide(b[0]) ? a + b : `${a} ${b}`;
}

export const endsSentence = (text: string) =>
  /[.!?…:。！？]["'”’»)\]」』]*$/.test(text);

/** The chosen sections as one text. */
export function joinSections(sections: Section[]): string {
  let all = "";
  for (const { text } of sections) {
    if (!text) continue;
    // A sentence can go on over the end of a page.
    if (all && !endsSentence(all) && /^\p{Ll}/u.test(text))
      all = joinLines(all, text, "remove");
    else all += (all && "\n\n") + text;
  }
  return all;
}

/**
 * Many text files have a fixed line length, which would be read with a pause
 * after every line. Poems and lists stay as they are.
 */
export function unwrap(text: string): string {
  const lines = text.split("\n").map((line) => line.trimEnd());
  const continued = lines.filter((line, i) => line.trim() && lines[i + 1]);
  const lengths = continued.map((line) => line.length).sort((a, b) => a - b);
  const typical = lengths[lengths.length >> 1] ?? 0;
  if (lengths.length < 10 || typical < 45 || (lengths.at(-1) ?? 0) > 100)
    return text;
  const out: string[] = [];
  let open = false;
  for (const line of lines) {
    const last = out.at(-1);
    if (line.trim() && open && last !== undefined)
      out[out.length - 1] = joinLines(last, line.trim(), "keep");
    else out.push(line);
    open = line.trim() !== "";
  }
  return out.join("\n");
}

const CHAPTER =
  /^(?:(?:chapter|part|book|act|kapitel|teil|chapitre|partie|cap[ií]tulo|parte|capitolo|del|hoofdstuk)\s+(?:\d+|[ivxlc]+|\p{L}+)\b.{0,60}|prologue|epilogue|第.{1,6}[章回节節].{0,30})$/iu;
/** Shorter ones are lines of a table of contents. */
const MIN_CHAPTER = 200;

/** The chapters of a plain text. One section if it has none. */
export function chapters(text: string): Section[] {
  const sections: Section[] = [{ title: "Start", text: "" }];
  for (const paragraph of text.split("\n")) {
    const title = paragraph.trim();
    if (CHAPTER.test(title)) sections.push({ title, text: "" });
    const last = sections.at(-1);
    if (last) last.text += `${paragraph}\n`;
  }
  const merged: Section[] = [];
  for (const section of sections) {
    const text = section.text.trim();
    const last = merged.at(-1);
    if (text.length >= MIN_CHAPTER || !last)
      merged.push({ title: section.title, text });
    else if (text) last.text += `\n\n${text}`;
  }
  const found = merged.filter((s) => s.text);
  return found.length > 1 ? found : [{ title: "", text }];
}
