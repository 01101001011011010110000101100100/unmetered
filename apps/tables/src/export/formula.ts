// Leading characters spreadsheets may interpret as a formula, including the
// full-width variants, optionally preceded by whitespace or control chars.
// eslint-disable-next-line no-control-regex
const FORMULA_START = /^[\s\u0000-\u001f]*[=+\-@＝＋－＠]/u;
// eslint-disable-next-line no-control-regex
const LEADING_CONTROL = /^[\t\r\n\u0000-\u001f]/;
/** Plain numbers such as -12.5, +3, 1e6 or -4% are never formulas. */
const PLAIN_NUMBER = /^[+-]?(\d[\d,]*(\.\d+)?|\.\d+)([eE][+-]?\d+)?%?$/;

export function isFormulaLike(value: string): boolean {
  if (!value) return false;
  if (!FORMULA_START.test(value) && !LEADING_CONTROL.test(value)) return false;
  return !PLAIN_NUMBER.test(value.trim()) || value.trim() !== value;
}

/**
 * Prefixes formula-like text with an apostrophe so spreadsheet applications
 * treat it as text. Plain signed numbers are left unchanged.
 */
export function protectFormula(value: string): string {
  return isFormulaLike(value) ? `'${value}` : value;
}
