import { detectTables, extractTable } from "../core/extraction";
import { cellText } from "../core/text";
import type { ExtractedTable, TableData } from "../core/types";
import { isRendered } from "../core/visibility";
import { isAbortError } from "../core/yield";
import { toClipboardTsv } from "../export/serialize";
import type { CollectionStatus, ControlAction } from "../messaging/protocol";
import {
  DEFAULT_COLLECT_OPTIONS,
  clampOptions,
  guessMode,
  mergePage,
  startCollection,
  type Collection,
  type CollectMode,
  type CollectOptions,
} from "./collect-logic";
import { brand, button, createHost, h, placeNear } from "./overlay-ui";
import { openWorkspace, saveFromPage } from "./save-client";

const CLICKABLE =
  'a[href],button,[role="button"],[role="link"],input[type="button"],input[type="submit"],[onclick]';

interface ControlDescriptor {
  tag: string;
  text: string;
  label: string;
  rect: DOMRect;
}

function controlText(element: Element): string {
  return (
    element.getAttribute("aria-label") ||
    (element as HTMLInputElement).value ||
    element.textContent ||
    element.getAttribute("title") ||
    ""
  )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

function describe(element: Element): ControlDescriptor {
  return {
    tag: element.tagName,
    text: (element.textContent ?? "").replace(/\s+/g, " ").trim(),
    label: element.getAttribute("aria-label") ?? "",
    rect: element.getBoundingClientRect(),
  };
}

function isDisabled(element: Element): boolean {
  return (
    (element as HTMLButtonElement).disabled === true ||
    element.getAttribute("aria-disabled") === "true" ||
    !!element.closest('[aria-disabled="true"],.disabled,[disabled]') ||
    /(^|\s)(is-)?disabled(\s|$)/i.test(element.getAttribute("class") ?? "") ||
    !isRendered(element)
  );
}

/** A link that would load another document (not same-page navigation). */
function navigatesAway(element: Element): string | null {
  const link = element.closest("a[href]") as HTMLAnchorElement | null;
  if (!link) return null;
  if (link.target && link.target !== "_self")
    return "This control opens a new tab or window. Choose a control that updates this page.";
  const href = link.getAttribute("href") ?? "";
  if (/^\s*(#|javascript:)/i.test(href)) return null;
  try {
    const url = new URL(link.href, location.href);
    const here = new URL(location.href);
    url.hash = "";
    here.hash = "";
    if (url.href !== here.href)
      return "This looks like a link to another page. If the page reloads, the browser will ask before leaving; collected rows are kept only on this page.";
  } catch {
    return null;
  }
  return null;
}

function signature(table: Element | null): string {
  if (!table?.isConnected) return "gone";
  const rows = table.querySelectorAll('tr,[role="row"]');
  const first = rows[1] ?? rows[0];
  const last = rows[rows.length - 1];
  return `${rows.length}|${(first?.textContent ?? "").slice(0, 300)}|${(last?.textContent ?? "").slice(0, 300)}`;
}

function scrollContainer(table: Element): Element | null {
  for (
    let parent = table.parentElement;
    parent;
    parent = parent.parentElement
  ) {
    if (parent === document.body || parent === document.documentElement) break;
    const style = getComputedStyle(parent);
    if (
      /(auto|scroll)/.test(style.overflowY) &&
      parent.scrollHeight > parent.clientHeight + 4
    )
      return parent;
  }
  return null;
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });

export interface CollectorDeps {
  nameOf(element: Element): string;
  onStatus(status: CollectionStatus): void;
}

export interface Collector {
  start(table: Element): void;
  control(action: ControlAction): void;
  status(): CollectionStatus;
  /** Current collected rows (complete or partial). */
  result(): (ExtractedTable & { pages: number }) | null;
  destroy(): void;
}

export function createCollector(deps: CollectorDeps): Collector {
  let state: CollectionStatus["state"] = "idle";
  let message = "";
  let tableElement: Element | null = null;
  let tableName = "";
  let tableRect: DOMRect | null = null;
  let firstHeaders: string[] = [];
  let control: Element | null = null;
  let descriptor: ControlDescriptor | null = null;
  let options: CollectOptions = { ...DEFAULT_COLLECT_OPTIONS };
  let collection: Collection | null = null;
  let notes: string[] = [];
  let run: AbortController | undefined;
  let resumeWaiter: (() => void) | undefined;
  let ui: ReturnType<typeof createHost> | undefined;
  let panel: HTMLElement | undefined;
  let picker: (() => void) | undefined;
  let savedId: string | undefined;

  const status = (): CollectionStatus => ({
    state,
    pages: collection?.pages ?? 0,
    rows: collection?.rows.length ?? 0,
    tableName,
    ...(message ? { message } : {}),
  });

  function setState(next: CollectionStatus["state"], text = message) {
    state = next;
    message = text;
    deps.onStatus(status());
    render();
  }

  function guard(event: BeforeUnloadEvent) {
    if (
      state === "running" ||
      state === "paused" ||
      (state === "done" && !savedId)
    ) {
      event.preventDefault();
      event.returnValue = "";
    }
  }

  function ensureUi() {
    if (ui) return;
    ui = createHost("collector");
    panel = h("div", {
      className: "panel column",
      role: "dialog",
      "aria-label": "Multi-page capture",
    });
    ui.ui.append(panel);
    window.addEventListener("beforeunload", guard);
    document.addEventListener("keydown", onKey, true);
  }

  function onKey(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    if (state === "picking" || state === "ready") {
      event.stopPropagation();
      control_("cancel");
    }
  }

  function teardownUi() {
    picker?.();
    picker = undefined;
    window.removeEventListener("beforeunload", guard);
    document.removeEventListener("keydown", onKey, true);
    ui?.host.remove();
    ui = undefined;
    panel = undefined;
  }

  function title(text: string) {
    const close = button("Close", { icon: "close", iconOnly: true });
    close.addEventListener("click", () =>
      control_(state === "running" || state === "paused" ? "finish" : "cancel"),
    );
    return h(
      "div",
      { className: "title" },
      brand(),
      h("span", { className: "grow", text }),
      close,
    );
  }

  function stats() {
    return h(
      "div",
      { className: "stats", role: "status", "aria-live": "polite" },
      h(
        "span",
        {},
        h("b", { text: (collection?.pages ?? 0).toLocaleString() }),
        "pages",
      ),
      h(
        "span",
        {},
        h("b", { text: (collection?.rows.length ?? 0).toLocaleString() }),
        "rows",
      ),
    );
  }

  function render() {
    if (!panel) return;
    panel.replaceChildren();
    if (state === "picking") {
      const cancel = button("Cancel");
      cancel.addEventListener("click", () => control_("cancel"));
      const scroll = button("Use scrolling instead");
      scroll.addEventListener("click", () => {
        picker?.();
        picker = undefined;
        control = null;
        descriptor = null;
        options = { ...options, mode: "scroll" };
        setState("ready", "");
      });
      panel.append(
        title("Multi-page capture"),
        h("p", { className: "note", text: `Table: ${tableName}` }),
        h("p", {
          text: "Click the page's Next or Load more button. It will not be activated yet.",
        }),
        h("div", { className: "actions" }, scroll, cancel),
      );
    } else if (state === "ready") {
      const mode = h(
        "select",
        { "aria-label": "How the page loads more rows" },
        h("option", { value: "next", text: "Next page (replaces rows)" }),
        h("option", { value: "more", text: "Load more (adds rows)" }),
        h("option", { value: "scroll", text: "Infinite scroll" }),
      ) as HTMLSelectElement;
      mode.value = options.mode;
      const pages = h("input", {
        type: "number",
        min: 2,
        max: 1000,
        value: options.maxPages,
        "aria-label": "Maximum pages",
      }) as HTMLInputElement;
      const wait = h("input", {
        type: "number",
        min: 1,
        max: 60,
        value: options.waitMs / 1000,
        "aria-label": "Wait for each page, in seconds",
      }) as HTMLInputElement;
      const delay = h("input", {
        type: "number",
        min: 0.25,
        max: 30,
        step: 0.25,
        value: options.delayMs / 1000,
        "aria-label": "Pause between pages, in seconds",
      }) as HTMLInputElement;
      const dedupe = h("input", {
        type: "checkbox",
        checked: options.dedupe,
      }) as HTMLInputElement;
      const start = button("Start collecting", { primary: true, icon: "play" });
      const cancel = button("Cancel");
      const repick = button("Choose another control");
      cancel.addEventListener("click", () => control_("cancel"));
      repick.addEventListener("click", () => beginPicking());
      start.addEventListener("click", () => {
        options = clampOptions({
          mode: mode.value as CollectMode,
          maxPages: Number(pages.value),
          waitMs: Number(wait.value) * 1000,
          delayMs: Number(delay.value) * 1000,
          dedupe: dedupe.checked,
        });
        if (options.mode !== "scroll" && !control) {
          beginPicking();
          return;
        }
        void begin();
      });
      const warning = control ? navigatesAway(control) : null;
      panel.append(
        title("Multi-page capture"),
        h(
          "p",
          { className: "note" },
          options.mode === "scroll" || !control
            ? "The page will be scrolled to load more rows."
            : `Control: “${controlText(control) || control.tagName.toLowerCase()}”`,
        ),
        warning ? h("p", { className: "warn", text: warning }) : "",
        h("label", { className: "field" }, "Mode", mode),
        h(
          "div",
          { className: "grid2" },
          h("label", { className: "field" }, "Max pages", pages),
          h("label", { className: "field" }, "Wait up to (s)", wait),
          h("label", { className: "field" }, "Pause between (s)", delay),
        ),
        h("label", { className: "check" }, dedupe, "Skip duplicate rows"),
        h("p", {
          className: "note",
          text: "Only the control you chose is clicked, at the pace above. Collection stops at the limit, when the control is disabled, or when the table stops changing.",
        }),
        h(
          "div",
          { className: "actions" },
          control ? repick : null,
          cancel,
          start,
        ),
      );
      start.focus({ preventScroll: true });
    } else if (state === "running" || state === "paused") {
      const pause = button(state === "running" ? "Pause" : "Resume", {
        icon: state === "running" ? "pause" : "play",
      });
      const finish = button("Finish", { primary: true, icon: "check" });
      const cancel = button("Cancel");
      pause.addEventListener("click", () =>
        control_(state === "running" ? "pause" : "resume"),
      );
      finish.addEventListener("click", () => control_("finish"));
      cancel.addEventListener("click", () => control_("cancel"));
      const progress = h("div", {
        className: "bar",
        role: "progressbar",
        "aria-label": "Pages collected",
      });
      const fill = h("i");
      fill.style.width = `${Math.min(100, ((collection?.pages ?? 0) / options.maxPages) * 100)}%`;
      progress.append(fill);
      progress.setAttribute("aria-valuemin", "0");
      progress.setAttribute("aria-valuemax", String(options.maxPages));
      progress.setAttribute("aria-valuenow", String(collection?.pages ?? 0));
      panel.append(
        title(state === "running" ? "Collecting pages…" : "Collection paused"),
        stats(),
        progress,
        h("p", {
          className: "note",
          text: message || `Limit: ${options.maxPages} pages`,
        }),
        h("div", { className: "actions" }, cancel, pause, finish),
      );
    } else if (state === "done") {
      const save = button(savedId ? "Saved" : "Save to workspace", {
        primary: true,
        icon: "save",
      });
      save.disabled = !!savedId || !collection?.rows.length;
      const copy = button("Copy", { icon: "copy" });
      copy.disabled = !collection?.rows.length;
      const open = button("Open workspace");
      open.hidden = !savedId;
      const discard = button("Discard");
      const feedback = h("p", { className: "note", role: "status" });
      save.addEventListener("click", () => {
        const table = currentTable();
        if (!table) return;
        save.disabled = true;
        feedback.textContent = "Saving…";
        saveFromPage(table, {
          name: tableName,
          pages: collection?.pages ?? 1,
          notes,
        })
          .then((id) => {
            savedId = id;
            render();
          })
          .catch((error: unknown) => {
            save.disabled = false;
            feedback.textContent =
              error instanceof Error
                ? error.message
                : "Could not save. Try again.";
          });
      });
      copy.addEventListener("click", () => {
        const table = currentTable();
        if (!table) return;
        navigator.clipboard
          .writeText(toClipboardTsv([table.headers, ...table.rows]))
          .then(() => (feedback.textContent = "Copied for spreadsheets."))
          .catch(
            () =>
              (feedback.textContent =
                "This page blocked copying. Use the extension popup."),
          );
      });
      open.addEventListener("click", () => openWorkspace(savedId));
      discard.addEventListener("click", () => control_("discard"));
      panel.append(
        title("Collection finished"),
        stats(),
        h("p", { className: "note", text: message }),
        h("p", {
          className: "note",
          text: savedId
            ? "Saved to your workspace on this device."
            : "Open the extension to preview, edit and export, or save it now.",
        }),
        feedback,
        h("div", { className: "actions" }, discard, copy, open, save),
      );
    }
    placeNear(panel, null);
  }

  function currentTable(): TableData | null {
    if (!collection) return null;
    return { headers: collection.headers, rows: collection.rows };
  }

  function beginPicking() {
    ensureUi();
    picker?.();
    const highlight = h("div", { className: "target", hidden: true });
    ui?.ui.append(highlight);
    let hovered: Element | null = null;
    const over = (event: PointerEvent) => {
      if (ui && event.composedPath().includes(ui.host)) return;
      const element =
        event.target instanceof Element
          ? event.target.closest(CLICKABLE)
          : null;
      hovered = element;
      if (!element) {
        highlight.hidden = true;
        return;
      }
      const rect = element.getBoundingClientRect();
      highlight.hidden = false;
      Object.assign(highlight.style, {
        left: `${rect.left - 2}px`,
        top: `${rect.top - 2}px`,
        width: `${rect.width + 4}px`,
        height: `${rect.height + 4}px`,
      });
    };
    const choose = (event: MouseEvent) => {
      if (ui && event.composedPath().includes(ui.host)) return;
      const element =
        event.target instanceof Element
          ? event.target.closest(CLICKABLE)
          : hovered;
      // Intercept every click while picking so nothing on the page activates.
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!element) return;
      const blocked = navigatesAway(element);
      if (blocked?.startsWith("This control opens a new tab")) {
        message = blocked;
        render();
        panel?.append(h("p", { className: "warn", text: blocked }));
        return;
      }
      control = element;
      descriptor = describe(element);
      options = { ...options, mode: guessMode(controlText(element)) };
      stop();
      setState("ready", "");
    };
    const swallow = (event: Event) => {
      if (ui && event.composedPath().includes(ui.host)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    document.addEventListener("pointerover", over, true);
    document.addEventListener("click", choose, true);
    document.addEventListener("pointerdown", swallow, true);
    document.addEventListener("mousedown", swallow, true);
    const stop = () => {
      document.removeEventListener("pointerover", over, true);
      document.removeEventListener("click", choose, true);
      document.removeEventListener("pointerdown", swallow, true);
      document.removeEventListener("mousedown", swallow, true);
      highlight.remove();
      picker = undefined;
    };
    picker = stop;
    setState("picking", "");
  }

  function resolveControl(): Element | null {
    if (control?.isConnected) return control;
    if (!descriptor) return null;
    const candidates = Array.from(
      document.querySelectorAll(descriptor.tag),
    ).filter(
      (element) =>
        (element.textContent ?? "").replace(/\s+/g, " ").trim() ===
          descriptor?.text &&
        (element.getAttribute("aria-label") ?? "") === descriptor.label,
    );
    let best: Element | null = null;
    let distance = Infinity;
    for (const candidate of candidates) {
      const rect = candidate.getBoundingClientRect();
      const d = Math.hypot(
        rect.left - descriptor.rect.left,
        rect.top - descriptor.rect.top,
      );
      if (d < distance) {
        best = candidate;
        distance = d;
      }
    }
    control = best;
    return best;
  }

  function relocateTable(): Element | null {
    if (tableElement?.isConnected) return tableElement;
    const tables = detectTables(document);
    const sameHeaders = tables.find((table) => {
      const row = table.querySelector('tr,[role="row"]');
      if (!row) return false;
      const cells = Array.from(row.children).map((cell) => cellText(cell));
      return (
        cells.slice(0, firstHeaders.length).join("\u0001") ===
        firstHeaders.join("\u0001")
      );
    });
    let best = sameHeaders ?? null;
    if (!best && tableRect) {
      let distance = Infinity;
      for (const table of tables) {
        const rect = table.getBoundingClientRect();
        const d = Math.hypot(
          rect.left - tableRect.left,
          rect.top - tableRect.top,
        );
        if (d < distance) {
          distance = d;
          best = table;
        }
      }
    }
    tableElement = best;
    return best;
  }

  async function waitForChange(
    before: string,
    signal: AbortSignal,
  ): Promise<boolean> {
    const deadline = Date.now() + options.waitMs;
    let lastMutation = Date.now();
    const observer = new MutationObserver(() => (lastMutation = Date.now()));
    observer.observe(document.body ?? document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    try {
      while (Date.now() < deadline) {
        await sleep(150, signal);
        const current = relocateTable();
        if (signature(current) !== before) {
          // Let the page settle: wait for 400 ms without DOM changes (max 3 s).
          const settleBy = Date.now() + 3000;
          while (Date.now() - lastMutation < 400 && Date.now() < settleBy)
            await sleep(100, signal);
          return true;
        }
      }
      return false;
    } finally {
      observer.disconnect();
    }
  }

  async function snapshot(signal: AbortSignal) {
    const table = relocateTable();
    if (!table) return null;
    tableRect = table.getBoundingClientRect();
    return extractTable(table, { signal });
  }

  async function begin() {
    if (!tableElement) return;
    run?.abort();
    const abort = new AbortController();
    run = abort;
    const signal = abort.signal;
    savedId = undefined;
    notes = [];
    setState("running", "Reading the first page…");
    try {
      const first = await snapshot(signal);
      if (!first) throw new Error("The table is no longer on the page.");
      firstHeaders = first.headers;
      notes = first.notes ?? [];
      collection = startCollection(first, options.dedupe);
      setState("running", "");
      let idle = 0;
      for (;;) {
        if (collection.pages >= options.maxPages) {
          finishWith(`Reached the limit of ${options.maxPages} pages.`);
          return;
        }
        if (state === "paused")
          await new Promise<void>((resolve) => (resumeWaiter = resolve));
        signal.throwIfAborted();
        const table = relocateTable();
        if (!table) {
          finishWith("The table is no longer on the page.");
          return;
        }
        const before = signature(table);
        if (options.mode === "scroll") {
          const container = scrollContainer(table);
          if (container)
            container.scrollTop += Math.max(200, container.clientHeight * 0.9);
          else
            window.scrollBy({
              top: Math.max(300, window.innerHeight * 0.9),
              behavior: "instant",
            });
        } else {
          const element = resolveControl();
          if (!element) {
            finishWith(
              "The control is no longer on the page; this looks like the last page.",
            );
            return;
          }
          if (isDisabled(element)) {
            finishWith(
              "The control is disabled; this looks like the last page.",
            );
            return;
          }
          (element as HTMLElement).click();
        }
        const changed = await waitForChange(before, signal);
        if (!changed) {
          finishWith(
            options.mode === "scroll"
              ? "No more rows loaded after scrolling; reached the end."
              : `The table did not change within ${options.waitMs / 1000} s; collection finished.`,
          );
          return;
        }
        const page = await snapshot(signal);
        if (!page) {
          finishWith("The table is no longer on the page.");
          return;
        }
        const result = mergePage(collection, page, options.mode);
        if (result.columnsChanged) {
          finishWith(
            "The table's columns changed, so collection stopped to keep columns aligned.",
          );
          return;
        }
        if (result.repeated) {
          finishWith(
            "The same page appeared again; this looks like the last page.",
          );
          return;
        }
        idle = result.added ? 0 : idle + 1;
        if (idle >= 2) {
          finishWith("No new rows were found in the last two attempts.");
          return;
        }
        setState(state === "paused" ? "paused" : "running", "");
        await sleep(options.delayMs, signal);
      }
    } catch (error) {
      if (isAbortError(error) || signal.aborted) return;
      finishWith(
        error instanceof Error
          ? error.message
          : "Collection stopped after an error.",
      );
    }
  }

  function finishWith(text: string) {
    run?.abort();
    run = undefined;
    resumeWaiter?.();
    resumeWaiter = undefined;
    setState("done", text);
  }

  function reset() {
    run?.abort();
    run = undefined;
    resumeWaiter?.();
    resumeWaiter = undefined;
    collection = null;
    control = null;
    descriptor = null;
    tableElement = null;
    savedId = undefined;
    message = "";
    teardownUi();
    state = "idle";
    deps.onStatus(status());
  }

  function control_(action: ControlAction) {
    if (action === "pause" && state === "running")
      setState("paused", "Paused.");
    else if (action === "resume" && state === "paused") {
      setState("running", "");
      resumeWaiter?.();
      resumeWaiter = undefined;
    } else if (
      action === "finish" &&
      (state === "running" || state === "paused")
    )
      finishWith("Finished by you.");
    else if (action === "cancel" || action === "discard") reset();
  }

  return {
    start(table) {
      reset();
      tableElement = table;
      tableName = deps.nameOf(table);
      tableRect = table.getBoundingClientRect();
      options = { ...DEFAULT_COLLECT_OPTIONS };
      beginPicking();
    },
    control: control_,
    status,
    result() {
      if (
        !collection ||
        (state !== "done" && state !== "paused" && state !== "running")
      )
        return null;
      return {
        id: "collection",
        caption: tableName,
        headers: collection.headers,
        rows: collection.rows.slice(),
        rowCount: collection.rows.length,
        columnCount: collection.headers.length,
        notes,
        pages: collection.pages,
      };
    },
    destroy: reset,
  };
}
