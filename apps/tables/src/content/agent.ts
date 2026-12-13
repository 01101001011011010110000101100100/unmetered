import { discoverTables, sortCandidates } from "../core/discovery";
import { ARIA_TABLE_SELECTOR, extractTable } from "../core/extraction";
import type { CandidateMeta, ExtractedTable } from "../core/types";
import { isAbortError, yieldToEventLoop } from "../core/yield";
import {
  COLLECTION_ID,
  POPUP_PORT,
  chunkSize,
  parsePopupRequest,
  type CollectionStatus,
  type PageMessage,
} from "../messaging/protocol";
import { needsScroll } from "../overlay-position";
import { createCollector } from "./collector";
import { createOutlines } from "./outlines";
import { startSelection } from "./selection";

type Port = ReturnType<typeof browser.runtime.connect>;

const INSTALLED = Symbol.for("unmetered-tables.agent");

/**
 * Page agent, injected on demand with activeTab + scripting. It only reacts
 * to messages from this extension and keeps no state beyond the page's life.
 */
export function installAgent(): void {
  const global = globalThis as typeof globalThis & { [INSTALLED]?: boolean };
  if (global[INSTALLED]) return;
  global[INSTALLED] = true;

  let tables = new Map<string, Element>();
  const ids = new WeakMap<Element, string>();
  const names = new WeakMap<Element, string>();
  let nextId = 0;
  let selected: Element | null = null;
  let popup: Port | undefined;
  let stopSelection: (() => void) | undefined;
  const extractions = new Map<number, AbortController>();

  const post = (port: Port | undefined, message: PageMessage) => {
    try {
      port?.postMessage(message);
      return true;
    } catch {
      return false;
    }
  };

  const outlines = createOutlines(() =>
    post(popup, { type: "tables-changed" }),
  );

  // While the popup is open, report tables that appear later (slow pages,
  // client-side rendering). Bounded work per batch, debounced, and stopped
  // as soon as the popup closes.
  const TABLE_SELECTOR = `table,${ARIA_TABLE_SELECTOR}`;
  let watcher: MutationObserver | undefined;
  let watchTimer: ReturnType<typeof setTimeout> | undefined;
  const stopWatching = () => {
    watcher?.disconnect();
    watcher = undefined;
    clearTimeout(watchTimer);
  };
  const watchForTables = () => {
    stopWatching();
    watcher = new MutationObserver((records) => {
      let checked = 0;
      for (const record of records)
        for (const node of record.addedNodes) {
          if (++checked > 500) return;
          if (
            node instanceof Element &&
            !node.closest("unmetered-tables-ui") &&
            (node.matches(TABLE_SELECTOR) || node.querySelector(TABLE_SELECTOR))
          ) {
            clearTimeout(watchTimer);
            watchTimer = setTimeout(() => {
              stopWatching();
              post(popup, { type: "tables-changed" });
            }, 600);
            return;
          }
        }
    });
    watcher.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  };
  const nameOf = (element: Element) => {
    const known = names.get(element);
    if (known) return known;
    const id = ids.get(element);
    return id ? `Table ${id.replace("table-", "")}` : "Table";
  };
  const collector = createCollector({
    nameOf,
    onStatus: (status: CollectionStatus) =>
      post(popup, { type: "collection-status", status }),
  });

  function idFor(element: Element): string {
    let id = ids.get(element);
    if (!id) {
      id = `table-${++nextId}`;
      ids.set(element, id);
    }
    return id;
  }

  function scan(): CandidateMeta[] {
    const found = discoverTables(document);
    const next = new Map<string, Element>();
    const result = found.map(({ element, meta }, index) => {
      const id = idFor(element);
      next.set(id, element);
      const candidate: CandidateMeta = {
        ...meta,
        id,
        number: index + 1,
        name: meta.name || `Table ${index + 1}`,
      };
      names.set(element, candidate.name);
      return candidate;
    });
    tables = next;
    return sortCandidates(result);
  }

  function locate(element: Element) {
    selected = element;
    outlines.select(ids.get(element) ?? null);
    const rect = element.getBoundingClientRect();
    let scroll = needsScroll(rect, {
      left: 0,
      top: 0,
      right: window.innerWidth,
      bottom: window.innerHeight,
    });
    for (
      let parent = element.parentElement;
      parent && !scroll;
      parent = parent.parentElement
    ) {
      const style = getComputedStyle(parent);
      if (
        /(auto|scroll|hidden|clip)/.test(
          `${style.overflowX} ${style.overflowY}`,
        )
      )
        scroll = needsScroll(rect, parent.getBoundingClientRect());
    }
    if (scroll)
      element.scrollIntoView({
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
        block: "nearest",
        inline: "nearest",
      });
  }

  async function stream(
    port: Port,
    reqId: number,
    table: ExtractedTable,
    pages: number,
    started: number,
    signal: AbortSignal,
  ) {
    if (
      !post(port, {
        type: "table-meta",
        reqId,
        id: table.id,
        caption: table.caption,
        headers: table.headers,
        rowCount: table.rows.length,
        columnCount: table.headers.length,
        notes: table.notes ?? [],
        pages,
      })
    )
      return;
    const size = chunkSize(table.headers.length);
    for (let start = 0; start < table.rows.length; start += size) {
      if (signal.aborted) return;
      if (
        !post(port, {
          type: "table-chunk",
          reqId,
          start,
          rows: table.rows.slice(start, start + size),
        })
      )
        return;
      await yieldToEventLoop();
    }
    if (!signal.aborted)
      post(port, {
        type: "table-done",
        reqId,
        elapsedMs: Math.round(performance.now() - started),
      });
  }

  async function extract(port: Port, reqId: number, id: string) {
    // One extraction per popup: switching tables cancels the previous one.
    for (const controller of extractions.values()) controller.abort();
    extractions.clear();
    const controller = new AbortController();
    extractions.set(reqId, controller);
    const started = performance.now();
    let lastProgress = 0;
    try {
      if (id === COLLECTION_ID) {
        const result = collector.result();
        if (!result) throw new Error("No collected rows are available.");
        await stream(
          port,
          reqId,
          result,
          result.pages,
          started,
          controller.signal,
        );
        return;
      }
      const element = tables.get(id);
      if (!element?.isConnected)
        throw new Error(
          "This table is no longer on the page. Refresh to scan again.",
        );
      const table = await extractTable(element, {
        signal: controller.signal,
        onProgress: (done, total) => {
          const now = performance.now();
          if (now - lastProgress < 120) return;
          lastProgress = now;
          post(port, { type: "progress", reqId, done, total });
        },
      });
      table.id = id;
      table.caption = table.caption || names.get(element) || "";
      await stream(port, reqId, table, 1, started, controller.signal);
    } catch (error) {
      if (isAbortError(error) || controller.signal.aborted) return;
      post(port, {
        type: "error",
        reqId,
        message:
          error instanceof Error
            ? error.message.slice(0, 900)
            : "Could not read this table.",
      });
    } finally {
      extractions.delete(reqId);
    }
  }

  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== POPUP_PORT || port.sender?.id !== browser.runtime.id)
      return;
    popup?.disconnect();
    popup = port;
    port.onMessage.addListener((raw: unknown) => {
      const message = parsePopupRequest(raw);
      if (!message || popup !== port) return;
      switch (message.type) {
        case "scan": {
          stopSelection?.();
          stopSelection = undefined;
          const candidates = scan();
          const selectedId =
            selected && tables.has(ids.get(selected) ?? "")
              ? (ids.get(selected) ?? null)
              : null;
          watchForTables();
          post(port, {
            type: "scan-result",
            reqId: message.reqId,
            tables: candidates,
            selectedId,
            collection: collector.status(),
            page: {
              title: document.title.slice(0, 1000),
              url: location.href.slice(0, 4096),
            },
          });
          break;
        }
        case "highlight": {
          const items = message.ids
            .map((id) => {
              const element = tables.get(id);
              const number = Number(id.replace("table-", ""));
              return element ? { id, element, number } : null;
            })
            .filter(
              (
                item,
              ): item is { id: string; element: Element; number: number } =>
                !!item,
            );
          // Use the display number from the latest scan.
          const order = Array.from(tables.keys());
          for (const item of items) item.number = order.indexOf(item.id) + 1;
          outlines.show(items);
          outlines.select(message.selectedId);
          break;
        }
        case "locate": {
          const element = tables.get(message.id);
          if (element?.isConnected) locate(element);
          break;
        }
        case "extract":
          void extract(port, message.reqId, message.id);
          break;
        case "cancel":
          extractions.get(message.reqId)?.abort();
          extractions.delete(message.reqId);
          break;
        case "select-mode":
          stopSelection?.();
          collector.control("cancel");
          stopSelection = startSelection({
            nameOf,
            onHighlight: (element) => {
              selected = element;
              const id = element ? ids.get(element) : undefined;
              outlines.select(id ?? null);
            },
            onCollect: (element) => {
              stopSelection = undefined;
              outlines.hide();
              collector.start(element);
            },
            onExit: () => {
              stopSelection = undefined;
              if (!popup) outlines.hide();
            },
          });
          break;
        case "collect-start": {
          const element = tables.get(message.id);
          if (!element?.isConnected) break;
          stopSelection?.();
          stopSelection = undefined;
          outlines.hide();
          collector.start(element);
          break;
        }
        case "collect-control":
          collector.control(message.action);
          break;
      }
    });
    port.onDisconnect.addListener(() => {
      if (popup !== port) return;
      popup = undefined;
      stopWatching();
      // Closing the popup cancels its in-flight extraction work.
      for (const controller of extractions.values()) controller.abort();
      extractions.clear();
      if (!stopSelection) outlines.hide();
    });
  });
}
