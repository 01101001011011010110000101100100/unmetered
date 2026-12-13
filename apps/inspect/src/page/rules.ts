/**
 * Reads the page's own stylesheets (where the browser allows it) to find the
 * rules matching an element, its :hover/:focus/:active rules, and @font-face
 * sources. Cross-origin stylesheets without CORS cannot be read; we count them.
 */
import {
  compareSpecificity,
  matchedSpecificity,
  stripStates,
  type Specificity,
} from "../core/specificity";
import { splitTopLevel } from "../core/values";
import { absoluteUrl } from "./dom";

export interface RuleDeclaration {
  property: string;
  value: string;
  important: boolean;
}

export interface MatchedRule {
  selector: string;
  specificity: Specificity;
  source: string;
  media?: string;
  declarations: RuleDeclaration[];
  order: number;
}

export interface StateRule {
  state: string;
  selector: string;
  source: string;
  declarations: RuleDeclaration[];
}

export interface FontFaceSource {
  family: string;
  weight: string;
  style: string;
  urls: string[];
}

export interface RuleReport {
  inline: RuleDeclaration[];
  matched: MatchedRule[];
  states: StateRule[];
  blockedSheets: number;
  truncated: boolean;
}

interface FlatRule {
  rule: CSSStyleRule;
  source: string;
  media?: string;
  order: number;
}

const MAX_RULES = 30_000;
const MAX_MATCHED = 80;

let cache: {
  key: string;
  rules: FlatRule[];
  blocked: number;
  fonts: FontFaceSource[];
  truncated: boolean;
} | null = null;

function sheetLabel(sheet: CSSStyleSheet, index: number): string {
  if (sheet.href) {
    try {
      const url = new URL(sheet.href);
      return url.pathname.split("/").filter(Boolean).pop() || url.hostname;
    } catch {
      return sheet.href.slice(0, 60);
    }
  }
  const owner = sheet.ownerNode as Element | null;
  if (owner?.localName === "style") return `<style> #${index + 1}`;
  return "constructed sheet";
}

export function parseDeclarations(cssText: string): RuleDeclaration[] {
  return splitTopLevel(cssText, ";")
    .map((part) => {
      const colon = part.indexOf(":");
      if (colon < 0) return null;
      const property = part.slice(0, colon).trim();
      let value = part.slice(colon + 1).trim();
      const important = /!\s*important$/i.test(value);
      if (important) value = value.replace(/!\s*important$/i, "").trim();
      return property
        ? { property, value: value.slice(0, 2000), important }
        : null;
    })
    .filter((d): d is RuleDeclaration => d !== null)
    .slice(0, 200);
}

function collect(): NonNullable<typeof cache> {
  const sheets = [
    ...document.styleSheets,
    ...(document.adoptedStyleSheets ?? []),
  ];
  const key = `${sheets.length}:${sheets.map((s) => s.href ?? "").join("|").length}`;
  if (cache && cache.key === key) return cache;
  const rules: FlatRule[] = [];
  const fonts: FontFaceSource[] = [];
  let blocked = 0;
  let truncated = false;
  let order = 0;

  const walk = (
    list: CSSRuleList,
    source: string,
    media: string | undefined,
    sheetHref: string,
  ) => {
    for (const rule of list) {
      if (rules.length >= MAX_RULES) {
        truncated = true;
        return;
      }
      if (rule instanceof CSSStyleRule) {
        rules.push({ rule, source, media, order: order++ });
      } else if (rule instanceof CSSMediaRule) {
        if (matchMedia(rule.conditionText).matches)
          walk(rule.cssRules, source, rule.conditionText, sheetHref);
      } else if (
        typeof CSSSupportsRule !== "undefined" &&
        rule instanceof CSSSupportsRule
      ) {
        if (CSS.supports(rule.conditionText))
          walk(rule.cssRules, source, media, sheetHref);
      } else if (rule instanceof CSSFontFaceRule) {
        const style = rule.style;
        const src = style.getPropertyValue("src");
        const urls = [...src.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)]
          .map((m) => absoluteUrl(m[1], sheetHref || document.baseURI))
          .filter(Boolean)
          .slice(0, 6);
        if (fonts.length < 200)
          fonts.push({
            family: style
              .getPropertyValue("font-family")
              .replace(/^["']|["']$/g, ""),
            weight: style.getPropertyValue("font-weight") || "400",
            style: style.getPropertyValue("font-style") || "normal",
            urls,
          });
      } else if (rule instanceof CSSImportRule) {
        try {
          if (rule.styleSheet)
            walk(
              rule.styleSheet.cssRules,
              sheetLabel(rule.styleSheet, 0),
              media,
              rule.styleSheet.href ?? sheetHref,
            );
        } catch {
          blocked++;
        }
      } else if ("cssRules" in rule) {
        // @layer, @container, @scope and other grouping rules.
        try {
          walk((rule as CSSGroupingRule).cssRules, source, media, sheetHref);
        } catch {
          // ignore unreadable groups
        }
      }
    }
  };

  sheets.forEach((sheet, index) => {
    let list: CSSRuleList;
    try {
      list = sheet.cssRules;
    } catch {
      blocked++;
      return;
    }
    if (sheet.disabled) return;
    if (sheet.media?.mediaText && !matchMedia(sheet.media.mediaText).matches)
      return;
    walk(
      list,
      sheetLabel(sheet, index),
      undefined,
      sheet.href ?? document.baseURI,
    );
  });
  cache = { key, rules, blocked, fonts, truncated };
  return cache;
}

export function invalidateRules(): void {
  cache = null;
}

export function fontFaceSources(): {
  fonts: FontFaceSource[];
  blocked: number;
} {
  const { fonts, blocked } = collect();
  return { fonts, blocked };
}

export function rulesFor(element: Element): RuleReport {
  const { rules, blocked, truncated } = collect();
  const matched: MatchedRule[] = [];
  const states: StateRule[] = [];
  const matches = (selector: string) => element.matches(selector);

  for (const { rule, source, media, order } of rules) {
    const text = rule.selectorText;
    if (!text) continue;
    const s = matchedSpecificity(text, matches);
    if (s && matched.length < MAX_MATCHED * 4) {
      matched.push({
        selector: text,
        specificity: s,
        source,
        media,
        declarations: parseDeclarations(rule.style.cssText),
        order,
      });
    }
    if (/:(hover|focus|active)/.test(text) && states.length < 60) {
      for (const part of splitTopLevel(text)) {
        const stripped = stripStates(part);
        if (!stripped) continue;
        let ok = false;
        try {
          ok = element.matches(stripped.base);
        } catch {
          ok = false;
        }
        if (!ok) continue;
        const declarations = parseDeclarations(rule.style.cssText);
        if (declarations.length)
          states.push({
            state: stripped.states.join(" + "),
            selector: part,
            source,
            declarations,
          });
        break;
      }
    }
  }
  // Highest precedence first: specificity, then later source order.
  matched.sort(
    (a, b) =>
      compareSpecificity(b.specificity, a.specificity) || b.order - a.order,
  );
  const inlineText = (element as HTMLElement).style?.cssText ?? "";
  return {
    inline: inlineText ? parseDeclarations(inlineText) : [],
    matched: matched.slice(0, MAX_MATCHED),
    states,
    blockedSheets: blocked,
    truncated,
  };
}
