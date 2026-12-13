// Page code in page.evaluate() runs in extension pages, where Chrome exposes
// the same API as WXT's `browser` under the name `chrome`.
declare const chrome: typeof browser;
