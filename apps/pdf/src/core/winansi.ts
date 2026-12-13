// Characters the 14 standard PDF fonts can encode (WinAnsiEncoding). Text
// outside this set is drawn as an image instead, so nothing is lost.
const EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";

export function isWinAnsiChar(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0;
  if (code >= 0x20 && code <= 0x7e) return true;
  if (code >= 0xa0 && code <= 0xff) return true;
  return EXTRA.includes(ch);
}

export function isWinAnsi(text: string): boolean {
  for (const ch of text.replace(/\r?\n/g, ""))
    if (!isWinAnsiChar(ch)) return false;
  return true;
}

export function splitLines(text: string, maxLines = 200): string[] {
  return text.replace(/\r\n?/g, "\n").split("\n").slice(0, maxLines);
}
