/**
 * Selector specificity (a, b, c) per Selectors Level 4, close enough for
 * ordering matched rules: :where() counts zero, :is()/:not()/:has() take their
 * most specific argument, pseudo-elements count as type selectors.
 */
import { splitTopLevel } from "./values";

export type Specificity = [number, number, number];

const PSEUDO_ELEMENTS = new Set([
  "before",
  "after",
  "first-line",
  "first-letter",
  "marker",
  "placeholder",
  "selection",
  "backdrop",
  "file-selector-button",
]);

export function compareSpecificity(x: Specificity, y: Specificity): number {
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

function maxOf(list: string): Specificity {
  let best: Specificity = [0, 0, 0];
  for (const part of splitTopLevel(list)) {
    const s = specificity(part);
    if (compareSpecificity(s, best) > 0) best = s;
  }
  return best;
}

export function specificity(selector: string): Specificity {
  const s: Specificity = [0, 0, 0];
  const text = selector.slice(0, 2000);
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "#") {
      s[0]++;
      i++;
      while (i < text.length && /[\w\-\\]/.test(text[i])) i++;
    } else if (ch === ".") {
      s[1]++;
      i++;
      while (i < text.length && /[\w\-\\]/.test(text[i])) i++;
    } else if (ch === "[") {
      s[1]++;
      let depth = 0;
      for (; i < text.length; i++) {
        if (text[i] === "[") depth++;
        if (text[i] === "]" && --depth === 0) break;
      }
      i++;
    } else if (ch === ":") {
      const element = text[i + 1] === ":";
      i += element ? 2 : 1;
      let name = "";
      while (i < text.length && /[\w-]/.test(text[i])) name += text[i++];
      let args = "";
      if (text[i] === "(") {
        let depth = 0;
        const start = i + 1;
        for (; i < text.length; i++) {
          if (text[i] === "(") depth++;
          if (text[i] === ")" && --depth === 0) break;
        }
        args = text.slice(start, i);
        i++;
      }
      const lower = name.toLowerCase();
      if (element || PSEUDO_ELEMENTS.has(lower)) s[2]++;
      else if (lower === "where") {
        // zero
      } else if (["is", "not", "has", "matches"].includes(lower)) {
        const inner = maxOf(args);
        s[0] += inner[0];
        s[1] += inner[1];
        s[2] += inner[2];
      } else if (lower === "nth-child" || lower === "nth-last-child") {
        s[1]++;
        const of = /\bof\b(.*)$/s.exec(args);
        if (of) {
          const inner = maxOf(of[1]);
          s[0] += inner[0];
          s[1] += inner[1];
          s[2] += inner[2];
        }
      } else s[1]++;
    } else if (/[a-zA-Z_]/.test(ch) || ch === "\\") {
      s[2]++;
      while (i < text.length && /[\w\-\\|]/.test(text[i])) i++;
    } else i++;
  }
  return s;
}

/** Specificity of the most specific selector in a list that `matches`. */
export function matchedSpecificity(
  selectorText: string,
  matches: (selector: string) => boolean,
): Specificity | null {
  let best: Specificity | null = null;
  for (const selector of splitTopLevel(selectorText)) {
    let ok = false;
    try {
      ok = matches(selector);
    } catch {
      ok = false;
    }
    if (!ok) continue;
    const s = specificity(selector);
    if (!best || compareSpecificity(s, best) > 0) best = s;
  }
  return best;
}

const STATE = /:(hover|focus-visible|focus-within|focus|active)\b/g;

/** States a selector reacts to, and the selector with them removed. */
export function stripStates(
  selector: string,
): { states: string[]; base: string } | null {
  const states = [...selector.matchAll(STATE)].map((m) => m[1]);
  if (states.length === 0) return null;
  // A bare ":hover" (nothing else in its compound) becomes "*".
  const base = selector
    .replace(
      STATE,
      (match: string, _state: string, offset: number, text: string) => {
        const prev = text[offset - 1];
        const next = text[offset + match.length];
        const startsCompound = prev === undefined || /[\s>+~(,]/.test(prev);
        const endsCompound = next === undefined || /[\s>+~),]/.test(next);
        return startsCompound && endsCompound ? "*" : "";
      },
    )
    .trim();
  return { states: [...new Set(states)], base: base || "*" };
}
