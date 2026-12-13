import { ownHidden } from "./visibility";

const SKIPPED = new Set([
  "SCRIPT",
  "STYLE",
  "TEMPLATE",
  "NOSCRIPT",
  "TABLE",
  "IFRAME",
  "OBJECT",
]);
const BLOCK = new Set([
  "DIV",
  "P",
  "LI",
  "UL",
  "OL",
  "DL",
  "DT",
  "DD",
  "SECTION",
  "ARTICLE",
  "HEADER",
  "FOOTER",
  "ASIDE",
  "NAV",
  "BLOCKQUOTE",
  "PRE",
  "FIGURE",
  "FIGCAPTION",
  "ADDRESS",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "TR",
]);
const NESTED_TABLE_ROLE = /^(table|grid|treegrid)$/;

function normalize(text: string): string {
  return text
    .replace(/[^\S\n]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Rendered-ish text of a cell: hidden descendants, scripts and nested tables
 * are excluded; <br> and block boundaries become line breaks. Form controls
 * contribute their current value, except password fields.
 */
export function cellText(cell: Element): string {
  if (cell.childElementCount === 0) return normalize(cell.textContent ?? "");
  const parts: string[] = [];
  const visit = (node: Node): void => {
    if (node.nodeType === 3) {
      parts.push(node.nodeValue ?? "");
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    if (element !== cell) {
      const tag = element.tagName;
      if (SKIPPED.has(tag)) return;
      const role = element.getAttribute("role");
      if (role && NESTED_TABLE_ROLE.test(role)) return;
      if (ownHidden(element)) return;
      if (tag === "BR" || tag === "HR") {
        parts.push("\n");
        return;
      }
      if (tag === "INPUT") {
        const input = element as HTMLInputElement;
        const type = (input.getAttribute("type") ?? "text").toLowerCase();
        if (type === "checkbox" || type === "radio")
          parts.push(
            (input.checked ?? input.hasAttribute("checked")) ? "✓" : "",
          );
        else if (
          !/^(password|hidden|file|button|submit|reset|image)$/.test(type)
        )
          parts.push(input.value ?? input.getAttribute("value") ?? "");
        return;
      }
      if (tag === "TEXTAREA") {
        parts.push((element as HTMLTextAreaElement).value ?? "");
        return;
      }
      if (tag === "SELECT") {
        const select = element as HTMLSelectElement;
        // DOM-only environments lack selectedOptions; mirror the default.
        const option = select.selectedOptions
          ? select.selectedOptions[0]
          : (select.querySelector("option[selected]") ??
            select.querySelector("option"));
        parts.push(option?.textContent ?? "");
        return;
      }
    }
    const block = element !== cell && BLOCK.has(element.tagName);
    if (block && parts.length && !parts[parts.length - 1].endsWith("\n"))
      parts.push("\n");
    for (let child = element.firstChild; child; child = child.nextSibling)
      visit(child);
    if (block) parts.push("\n");
  };
  visit(cell);
  return normalize(parts.join(""));
}

/** Short single-line text for labels and samples. */
export function shortText(text: string, max: number): string {
  const single = text.replace(/\s+/g, " ").trim();
  return single.length > max ? `${single.slice(0, max - 1)}…` : single;
}
