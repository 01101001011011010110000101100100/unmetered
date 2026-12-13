import { useCallback, useEffect, useRef, useState } from "react";
import type { CandidateMeta, ExtractedTable, PageInfo } from "../../core/types";
import {
  POPUP_PORT,
  parsePageMessage,
  type CollectionStatus,
  type ControlAction,
  type PopupRequest,
} from "../../messaging/protocol";

type Port = ReturnType<typeof browser.tabs.connect>;

export type SessionState =
  | { kind: "connecting" }
  | { kind: "unavailable"; title: string; message: string; retry: boolean }
  | { kind: "disconnected" }
  | {
      kind: "ready";
      tables: CandidateMeta[];
      page: PageInfo;
      selectedId: string | null;
    };

export interface ExtractionState {
  id: string;
  status: "loading" | "ready" | "error";
  progress?: { done: number; total: number };
  table?: ExtractedTable;
  pages?: number;
  elapsedMs?: number;
  error?: string;
}

const IDLE_COLLECTION: CollectionStatus = {
  state: "idle",
  pages: 0,
  rows: 0,
  tableName: "",
};

/** Pages extensions may never script, with a user-facing explanation. */
export function restrictionFor(
  url: string | undefined,
): { title: string; message: string } | null {
  if (!url) return null;
  if (
    /^(chrome|edge|brave|opera|vivaldi|about|devtools|chrome-extension|chrome-search|chrome-untrusted|view-source|moz-extension):/i.test(
      url,
    )
  )
    return {
      title: "Browser page",
      message:
        "Chrome doesn't let extensions read its own pages. Open a website with a table, then try again.",
    };
  if (
    /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/i.test(
      url,
    )
  )
    return {
      title: "Protected page",
      message:
        "The Chrome Web Store doesn't allow extensions to read its pages.",
    };
  if (!/^(https?|file):/i.test(url))
    return {
      title: "Unsupported page",
      message: "Unmetered Tables works on web pages (http and https).",
    };
  return null;
}

/** Maps Chrome's scripting errors to actionable messages. */
export function explainInjectionError(
  error: unknown,
  url?: string,
): { title: string; message: string } {
  const text = error instanceof Error ? error.message : String(error);
  if (/file:|file URL/i.test(text) || url?.startsWith("file:"))
    return {
      title: "Local file access is off",
      message:
        "To read tables in local files, open chrome://extensions, choose Details for Unmetered Tables and turn on “Allow access to file URLs”.",
    };
  if (/cannot be scripted|gallery|chrome:\/\/|edge:\/\//i.test(text))
    return {
      title: "Protected page",
      message: "This page can't be read by extensions.",
    };
  if (/No tab with id|tab was closed/i.test(text))
    return { title: "Tab closed", message: "The tab is no longer available." };
  if (/frame|error page|Cannot access contents/i.test(text))
    return {
      title: "Page not accessible",
      message:
        "Chrome didn't grant access to this page. Reload the page, then click the Unmetered Tables icon again.",
    };
  return {
    title: "Couldn't read this page",
    message: `Reload the page and try again. (${text.slice(0, 160)})`,
  };
}

export function usePageSession() {
  const [state, setState] = useState<SessionState>({ kind: "connecting" });
  const [extraction, setExtraction] = useState<ExtractionState | null>(null);
  const [collection, setCollection] =
    useState<CollectionStatus>(IDLE_COLLECTION);
  const [changed, setChanged] = useState(false);
  const port = useRef<Port | null>(null);
  const tabId = useRef<number | undefined>(undefined);
  const nextReq = useRef(1);
  const scanReq = useRef(0);
  const extractReq = useRef(0);
  const assembling = useRef<{ table: ExtractedTable; pages: number } | null>(
    null,
  );
  const tableIds = useRef<string[]>([]);

  const send = useCallback((message: PopupRequest) => {
    try {
      port.current?.postMessage(message);
      return true;
    } catch {
      return false;
    }
  }, []);

  const handleMessage = useCallback(
    (raw: unknown) => {
      const message = parsePageMessage(raw);
      if (!message) return;
      switch (message.type) {
        case "scan-result":
          if (message.reqId !== scanReq.current) return;
          setCollection(message.collection);
          tableIds.current = message.tables.map((table) => table.id);
          setState({
            kind: "ready",
            tables: message.tables,
            page: message.page,
            selectedId: message.selectedId,
          });
          send({
            type: "highlight",
            ids: message.tables.map((table) => table.id),
            selectedId: message.selectedId,
          });
          return;
        case "progress":
          if (message.reqId !== extractReq.current) return;
          setExtraction((current) =>
            current?.status === "loading"
              ? {
                  ...current,
                  progress: { done: message.done, total: message.total },
                }
              : current,
          );
          return;
        case "table-meta":
          if (message.reqId !== extractReq.current) return;
          assembling.current = {
            table: {
              id: message.id,
              caption: message.caption,
              headers: message.headers,
              rows: [],
              rowCount: message.rowCount,
              columnCount: message.columnCount,
              notes: message.notes,
            },
            pages: message.pages,
          };
          return;
        case "table-chunk": {
          const current = assembling.current;
          if (message.reqId !== extractReq.current || !current) return;
          const { table } = current;
          const valid =
            message.start === table.rows.length &&
            table.rows.length + message.rows.length <= table.rowCount &&
            message.rows.every((row) => row.length === table.columnCount);
          if (!valid) {
            assembling.current = null;
            setExtraction((state) =>
              state
                ? {
                    ...state,
                    status: "error",
                    error:
                      "The page sent malformed data. Refresh and try again.",
                  }
                : state,
            );
            return;
          }
          for (const row of message.rows) table.rows.push(row);
          setExtraction((state) =>
            state?.status === "loading"
              ? {
                  ...state,
                  progress: { done: table.rows.length, total: table.rowCount },
                }
              : state,
          );
          return;
        }
        case "table-done": {
          const current = assembling.current;
          if (message.reqId !== extractReq.current || !current) return;
          assembling.current = null;
          if (current.table.rows.length !== current.table.rowCount) {
            setExtraction((state) =>
              state
                ? {
                    ...state,
                    status: "error",
                    error: "The transfer was incomplete. Try again.",
                  }
                : state,
            );
            return;
          }
          setExtraction((state) =>
            state
              ? {
                  ...state,
                  status: "ready",
                  table: current.table,
                  pages: current.pages,
                  elapsedMs: message.elapsedMs,
                  progress: undefined,
                }
              : state,
          );
          return;
        }
        case "error":
          if (message.reqId !== extractReq.current) return;
          assembling.current = null;
          setExtraction((state) =>
            state
              ? { ...state, status: "error", error: message.message }
              : state,
          );
          return;
        case "tables-changed":
          setChanged(true);
          return;
        case "collection-status":
          setCollection(message.status);
          return;
      }
    },
    [send],
  );

  const connect = useCallback(async () => {
    setState({ kind: "connecting" });
    setChanged(false);
    port.current?.disconnect();
    port.current = null;
    let url: string | undefined;
    try {
      const [tab] = await browser.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (tab?.id === undefined) {
        setState({
          kind: "unavailable",
          title: "No page",
          message:
            "Open a web page with a table, then click the Unmetered Tables icon.",
          retry: true,
        });
        return;
      }
      tabId.current = tab.id;
      url = tab.url;
      const restricted = restrictionFor(url);
      if (restricted) {
        setState({ kind: "unavailable", ...restricted, retry: false });
        return;
      }
      await browser.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["/scan.js"],
      });
      const next = browser.tabs.connect(tab.id, {
        name: POPUP_PORT,
        frameId: 0,
      });
      port.current = next;
      next.onMessage.addListener((message: unknown) => {
        if (port.current === next) handleMessage(message);
      });
      next.onDisconnect.addListener(() => {
        if (port.current !== next) return;
        port.current = null;
        assembling.current = null;
        setExtraction((current) =>
          current?.status === "loading"
            ? {
                ...current,
                status: "error",
                error:
                  "The page navigated or reloaded while reading this table.",
              }
            : current,
        );
        setState({ kind: "disconnected" });
      });
      scanReq.current = nextReq.current++;
      next.postMessage({
        type: "scan",
        reqId: scanReq.current,
      } satisfies PopupRequest);
    } catch (error) {
      setState({
        kind: "unavailable",
        ...explainInjectionError(error, url),
        retry: true,
      });
    }
  }, [handleMessage]);

  useEffect(() => {
    void connect();
    return () => {
      // Disconnecting cancels any extraction still running in the page.
      port.current?.disconnect();
      port.current = null;
    };
  }, [connect]);

  const refresh = useCallback(() => {
    setExtraction(null);
    if (!port.current) {
      void connect();
      return;
    }
    setChanged(false);
    scanReq.current = nextReq.current++;
    if (!send({ type: "scan", reqId: scanReq.current })) void connect();
  }, [connect, send]);

  const extract = useCallback(
    (id: string) => {
      if (extractReq.current)
        send({ type: "cancel", reqId: extractReq.current });
      const reqId = nextReq.current++;
      extractReq.current = reqId;
      assembling.current = null;
      setExtraction({ id, status: "loading" });
      setState((current) =>
        current.kind === "ready" ? { ...current, selectedId: id } : current,
      );
      if (id !== "collection") {
        send({ type: "locate", id });
        send({ type: "highlight", ids: tableIds.current, selectedId: id });
      }
      if (!send({ type: "extract", reqId, id }))
        setExtraction({
          id,
          status: "error",
          error: "The page is no longer connected. Refresh to scan again.",
        });
    },
    [send],
  );

  const cancel = useCallback(() => {
    if (extractReq.current) send({ type: "cancel", reqId: extractReq.current });
    extractReq.current = 0;
    assembling.current = null;
    setExtraction(null);
  }, [send]);

  const selectOnPage = useCallback(() => {
    if (send({ type: "select-mode" })) window.close();
  }, [send]);

  const collect = useCallback(
    (id: string) => {
      if (send({ type: "collect-start", id })) window.close();
    },
    [send],
  );

  const controlCollection = useCallback(
    (action: ControlAction) => {
      send({ type: "collect-control", action });
      if (action === "discard" || action === "cancel") {
        setExtraction((current) =>
          current?.id === "collection" ? null : current,
        );
      }
    },
    [send],
  );

  return {
    state,
    extraction,
    collection,
    changed,
    refresh,
    extract,
    cancel,
    selectOnPage,
    collect,
    controlCollection,
  };
}
