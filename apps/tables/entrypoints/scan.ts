import {
  detectTables,
  extractTable,
  type ExtractedTable,
} from "../src/extraction";
import { toolbarPosition } from "../src/overlay-position";

export default defineUnlistedScript(() => {
  const marker = globalThis as typeof globalThis & {
    __unmeteredInstalled?: boolean;
  };
  if (marker.__unmeteredInstalled) return;
  marker.__unmeteredInstalled = true;
  let cleanup: (() => void) | undefined;
  function selectMode() {
    cleanup?.();
    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = `:host{all:initial} [hidden]{display:none!important} .box{position:fixed;border:2px dashed #a3e635;box-sizing:border-box;pointer-events:none;z-index:2147483646} .box.selected{border-style:solid} .bar{position:fixed;z-index:2147483647;display:flex;gap:6px;align-items:center;max-width:calc(100vw - 8px);box-sizing:border-box;padding:6px;border:1px solid #4a5260;border-radius:8px;background:#1c2028;color:white;font:13px system-ui;box-shadow:0 4px 16px #0006} .label{min-width:0;max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap} button{font:inherit;white-space:nowrap;border:0;border-radius:5px;padding:6px;background:#a3e635;color:#101217;cursor:pointer} button:disabled{opacity:.6;cursor:wait} button:focus-visible{outline:2px solid white;outline-offset:2px}`;
    const box = document.createElement("div");
    box.className = "box";
    box.hidden = true;
    const bar = document.createElement("div");
    bar.className = "bar";
    bar.hidden = true;
    const label = document.createElement("span");
    label.className = "label";
    label.setAttribute("role", "status");
    const capture = document.createElement("button");
    capture.textContent = "Save to workspace";
    const copy = document.createElement("button");
    copy.textContent = "Copy";
    const close = document.createElement("button");
    close.textContent = "Exit";
    bar.append(label, capture, copy, close);
    shadow.append(style, box, bar);
    document.documentElement.append(host);
    let current: HTMLTableElement | null = null;
    let locked = false;
    let disposed = false;
    let controller: AbortController | undefined;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let currentData: ExtractedTable | undefined;
    const resizeObserver = new ResizeObserver(() => position());
    const mutationObserver = new MutationObserver(() => {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        void inspect();
      }, 150);
    });
    function position() {
      if (!current?.isConnected) {
        box.hidden = true;
        bar.hidden = true;
        return;
      }
      const rect = current.getBoundingClientRect();
      Object.assign(box.style, {
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
      });
      const { x, y } = toolbarPosition(
        rect,
        bar.offsetWidth,
        bar.offsetHeight,
        window.innerWidth,
        window.innerHeight,
      );
      Object.assign(bar.style, { left: `${x}px`, top: `${y}px` });
    }
    async function inspect() {
      if (!current || !current.isConnected || disposed) return;
      controller?.abort();
      const abort = new AbortController();
      controller = abort;
      const target = current;
      currentData = undefined;
      label.textContent = "Inspecting table...";
      label.title = label.textContent;
      capture.disabled = true;
      copy.disabled = true;
      try {
        const data = await extractTable(target, { signal: abort.signal });
        if (disposed || abort.signal.aborted || current !== target) return;
        currentData = data;
        label.textContent = `${data.caption || "Table"} - ${data.rowCount} data rows - ${data.columnCount} columns`;
        label.title = label.textContent;
        capture.disabled = false;
        copy.disabled = false;
        position();
      } catch (error) {
        if (disposed || abort.signal.aborted) return;
        label.textContent =
          error instanceof Error ? error.message : "Could not inspect table.";
        label.title = label.textContent;
        position();
      }
    }
    function choose(table: HTMLTableElement, select: boolean) {
      if (current !== table) {
        current = table;
        currentData = undefined;
        resizeObserver.disconnect();
        mutationObserver.disconnect();
        resizeObserver.observe(table);
        mutationObserver.observe(table, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
        });
        box.hidden = false;
        bar.hidden = false;
        void inspect();
      }
      locked = select;
      box.classList.toggle("selected", locked);
      position();
    }
    function hover(event: PointerEvent) {
      if (locked || event.composedPath().includes(host)) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const table = target.closest("table");
      if (!table || table.getClientRects().length === 0 || table === current)
        return;
      choose(table, false);
    }
    function select(event: MouseEvent) {
      if (event.composedPath().includes(host)) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const table = target.closest("table");
      if (!table || table.getClientRects().length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      choose(table, true);
    }
    function key(event: KeyboardEvent) {
      if (event.key === "Escape") cleanup?.();
    }
    close.addEventListener("click", () => cleanup?.());
    capture.addEventListener("click", () => {
      const data = currentData;
      if (!data) return;
      capture.disabled = true;
      void (async () => {
        try {
          const existing = await browser.storage.local.get("captures");
          await browser.storage.local.set({
            captures: [
              ...(Array.isArray(existing.captures) ? existing.captures : []),
              data,
            ],
            selectedCapture: Array.isArray(existing.captures)
              ? existing.captures.length
              : 0,
          });
          if (currentData === data)
            label.textContent =
              "Saved to workspace. Open the extension to view.";
        } catch {
          if (currentData === data)
            label.textContent = "Could not save. Check available storage.";
        } finally {
          if (currentData === data) capture.disabled = false;
          label.title = label.textContent;
          position();
        }
      })();
    });
    copy.addEventListener("click", () => {
      const data = currentData;
      if (!data) return;
      copy.disabled = true;
      void (async () => {
        try {
          await navigator.clipboard.writeText(
            [data.headers, ...data.rows]
              .map((row) => row.join("\t"))
              .join("\n"),
          );
          if (currentData === data) label.textContent = "Copied to clipboard.";
        } catch {
          if (currentData === data)
            label.textContent = "Copy failed. Try again.";
        } finally {
          if (currentData === data) copy.disabled = false;
          label.title = label.textContent;
          position();
        }
      })();
    });
    document.addEventListener("pointerover", hover, true);
    document.addEventListener("click", select, true);
    document.addEventListener("keydown", key, true);
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    cleanup = () => {
      disposed = true;
      controller?.abort();
      clearTimeout(refreshTimer);
      document.removeEventListener("pointerover", hover, true);
      document.removeEventListener("click", select, true);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      host.remove();
      cleanup = undefined;
    };
  }
  browser.runtime.onMessage.addListener((message: unknown, sender) => {
    if (
      sender.id !== browser.runtime.id ||
      !message ||
      typeof message !== "object" ||
      !("type" in message)
    )
      return;
    if (message.type === "unmetered-select") {
      selectMode();
      return Promise.resolve({ ok: true });
    }
    if (message.type !== "unmetered-scan") return;
    cleanup?.();
    return (async () => {
      const results = [];
      for (const table of detectTables(document))
        results.push(await extractTable(table));
      return results;
    })();
  });
});
