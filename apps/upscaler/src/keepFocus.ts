/**
 * Buttons here often replace each other: "Enlarge" becomes the progress, then
 * "Save image". Without this the keyboard would start again at the top of the
 * window each time, and a screen reader would fall silent.
 *
 * When the focused control inside `area` goes away, the focus moves to the next
 * one of a list, to what is marked with `data-next`, or to the heading.
 */
export function keepFocus(area: HTMLElement) {
  let last: HTMLElement | null = null;
  let row: Element | null = null;
  let list: Element | null = null;
  let index = 0;

  const isOff = (e: Element) => e.matches(":disabled");
  const isLost = () =>
    document.activeElement === null || document.activeElement === document.body;
  const usable = (e: Element | null | undefined) =>
    [...(e?.querySelectorAll<HTMLElement>("button") ?? [])]
      .reverse()
      .find((b) => !isOff(b));

  const onFocus = (e: FocusEvent) => {
    const { target } = e;
    if (!(target instanceof HTMLElement) || target === area) return;
    last = target;
    row = target.closest("li");
    list = row?.parentElement ?? null;
    index = row && list ? [...list.children].indexOf(row) : 0;
  };
  // Leaving on purpose, such as with a click next to it, is not a loss.
  const onBlur = () =>
    setTimeout(() => {
      if (last?.isConnected && !isOff(last) && document.activeElement !== last)
        if (isLost() || area === document.activeElement) last = null;
    });

  const restore = () => {
    if (!last || !isLost()) return;
    if (last.isConnected) {
      // Only switched off for a moment, for example while a dialog is open.
      if (!isOff(last)) last.focus();
      return;
    }
    const near = row?.isConnected
      ? row
      : list?.isConnected
        ? (list.children[index] ?? list.lastElementChild)
        : null;
    const next =
      usable(near) ??
      [...area.querySelectorAll<HTMLElement>("[data-next]")].find(
        (e) => !isOff(e),
      ) ??
      area.querySelector("h1");
    if (next?.tagName === "H1") next.tabIndex = -1;
    next?.focus({ preventScroll: next.tagName === "H1" });
  };

  const observer = new MutationObserver(restore);
  observer.observe(area, {
    childList: true,
    subtree: true,
    attributeFilter: ["disabled"],
  });
  area.addEventListener("focusin", onFocus);
  area.addEventListener("focusout", onBlur);
  return () => {
    observer.disconnect();
    area.removeEventListener("focusin", onFocus);
    area.removeEventListener("focusout", onBlur);
  };
}
