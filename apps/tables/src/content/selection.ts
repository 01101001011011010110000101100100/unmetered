import { ARIA_TABLE_SELECTOR, extractTable } from "../core/extraction";
import type { ExtractedTable } from "../core/types";
import { isAbortError } from "../core/yield";
import { toClipboardTsv } from "../export/serialize";
import { brand, button, createHost, h, placeNear } from "./overlay-ui";
import { openWorkspace, saveFromPage } from "./save-client";

export interface SelectionDeps {
  nameOf(element: Element): string;
  onHighlight(element: Element | null): void;
  onCollect(element: Element): void;
  onExit(): void;
}

const TABLE_SELECTOR = `table,${ARIA_TABLE_SELECTOR}`;

function tableAt(target: EventTarget | null): Element | null {
  if (!(target instanceof Element)) return null;
  const table = target.closest(TABLE_SELECTOR);
  return table && table.getClientRects().length ? table : null;
}

/** Explicit on-page table picking with a compact floating toolbar. */
export function startSelection(deps: SelectionDeps): () => void {
  const { host, ui } = createHost("selection");
  const target = h("div", { className: "target", hidden: true });
  const exitButton = button("Exit", { title: "Exit selection (Esc)" });
  const hint = h(
    "div",
    { className: "hint", role: "status" },
    brand(),
    h("span", { text: "Click a table to select it" }),
    h("kbd", { text: "Esc" }),
    exitButton,
  );
  const label = h("span", {
    className: "label",
    role: "status",
    "aria-live": "polite",
  });
  const save = button("Save", {
    icon: "save",
    primary: true,
    title: "Save to workspace",
  });
  const copy = button("Copy", { icon: "copy", title: "Copy for spreadsheets" });
  const collect = button("Pages", {
    icon: "pages",
    title: "Collect multiple pages",
  });
  const open = button("Open workspace", { title: "Open the saved table" });
  open.hidden = true;
  const close = button("Exit selection", {
    icon: "close",
    iconOnly: true,
    title: "Exit (Esc)",
  });
  const toolbar = h(
    "div",
    { className: "panel", role: "toolbar", "aria-label": "Unmetered Tables" },
    brand(),
    label,
    h("span", { className: "sep" }),
    save,
    copy,
    collect,
    open,
    close,
  );
  toolbar.hidden = true;
  ui.append(target, hint, toolbar);

  let hovered: Element | null = null;
  let locked: Element | null = null;
  let data: ExtractedTable | undefined;
  let controller: AbortController | undefined;
  let frame = 0;
  let savedId: string | undefined;
  let disposed = false;

  const setLabel = (text: string, strong?: string) => {
    label.replaceChildren();
    if (strong) label.append(h("b", { text: strong }), " ");
    label.append(text);
    label.title = label.textContent ?? "";
    schedule();
  };

  function position() {
    frame = 0;
    const element = locked ?? hovered;
    if (!element?.isConnected) {
      target.hidden = true;
      if (locked) {
        toolbar.hidden = true;
        locked = null;
      }
      return;
    }
    const rect = element.getBoundingClientRect();
    target.hidden = false;
    target.classList.toggle("locked", !!locked);
    Object.assign(target.style, {
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
    if (locked) placeNear(toolbar, rect);
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(position);
  }

  async function inspect(element: Element) {
    controller?.abort();
    const abort = new AbortController();
    controller = abort;
    data = undefined;
    savedId = undefined;
    open.hidden = true;
    save.disabled = copy.disabled = true;
    setLabel("Reading table…");
    try {
      const result = await extractTable(element, {
        signal: abort.signal,
        onProgress: (done, total) =>
          setLabel(
            `Reading table… ${Math.round((done / Math.max(1, total)) * 100)}%`,
          ),
      });
      if (abort.signal.aborted || disposed) return;
      data = result;
      save.disabled = copy.disabled = false;
      setLabel(
        `${result.rowCount.toLocaleString()} rows × ${result.columnCount.toLocaleString()} columns`,
        deps.nameOf(element),
      );
    } catch (error) {
      if (isAbortError(error) || disposed) return;
      setLabel(
        error instanceof Error ? error.message : "Could not read this table.",
      );
    }
  }

  function lock(element: Element) {
    locked = element;
    hovered = element;
    toolbar.hidden = false;
    hint.hidden = true;
    deps.onHighlight(element);
    void inspect(element);
    schedule();
    save.focus({ preventScroll: true });
  }

  function onPointerOver(event: PointerEvent) {
    if (locked || event.composedPath().includes(host)) return;
    const table = tableAt(event.target);
    if (table !== hovered) {
      hovered = table;
      schedule();
    }
  }
  function onClick(event: MouseEvent) {
    if (event.composedPath().includes(host)) return;
    const table = tableAt(event.target);
    if (!table) {
      if (locked) {
        // Clicking elsewhere returns to picking.
        locked = null;
        toolbar.hidden = true;
        hint.hidden = false;
        controller?.abort();
        schedule();
      }
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    lock(table);
  }
  function onKey(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.stopPropagation();
      cleanup();
    }
  }

  save.addEventListener("click", () => {
    const current = data;
    const element = locked;
    if (!current || !element) return;
    save.disabled = true;
    setLabel("Saving…");
    saveFromPage(current, {
      name: deps.nameOf(element),
      pages: 1,
      notes: current.notes ?? [],
    })
      .then((id) => {
        if (data !== current) return;
        savedId = id;
        open.hidden = false;
        setLabel("Saved to your workspace on this device.");
      })
      .catch((error: unknown) => {
        if (data !== current) return;
        setLabel(
          error instanceof Error ? error.message : "Could not save this table.",
        );
      })
      .finally(() => {
        if (data === current) save.disabled = false;
      });
  });
  open.addEventListener("click", () => openWorkspace(savedId));
  copy.addEventListener("click", () => {
    const current = data;
    if (!current) return;
    navigator.clipboard
      .writeText(toClipboardTsv([current.headers, ...current.rows]))
      .then(() => {
        if (data === current)
          setLabel(
            `Copied ${current.rowCount.toLocaleString()} rows for spreadsheets.`,
          );
      })
      .catch(() => {
        if (data === current)
          setLabel(
            "This page blocked copying. Use the extension popup to copy.",
          );
      });
  });
  collect.addEventListener("click", () => {
    const element = locked;
    if (!element) return;
    cleanup(false);
    deps.onCollect(element);
  });
  close.addEventListener("click", () => cleanup());
  exitButton.addEventListener("click", () => cleanup());

  document.addEventListener("pointerover", onPointerOver, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("scroll", schedule, { capture: true, passive: true });
  window.addEventListener("resize", schedule, { passive: true });
  const resize = new ResizeObserver(schedule);
  resize.observe(document.documentElement);

  function cleanup(notify = true) {
    if (disposed) return;
    disposed = true;
    controller?.abort();
    cancelAnimationFrame(frame);
    document.removeEventListener("pointerover", onPointerOver, true);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("scroll", schedule, true);
    window.removeEventListener("resize", schedule);
    resize.disconnect();
    host.remove();
    if (notify) deps.onExit();
  }
  return () => cleanup(false);
}
