import type { CandidateKind, CandidateMeta, PageInfo } from "../core/types";

export const POPUP_PORT = "unmetered-popup";
export const SAVE_PORT = "unmetered-save";
export const COLLECTION_ID = "collection";

const MAX_IDS = 5000;
const MAX_ID = 64;
/** Cells per streamed chunk; keeps each message well under Chrome's limit. */
export const CHUNK_CELLS = 40_000;

export type CollectionState =
  | "idle"
  | "picking"
  | "ready"
  | "running"
  | "paused"
  | "done";

export interface CollectionStatus {
  state: CollectionState;
  pages: number;
  rows: number;
  tableName: string;
  message?: string;
}

export type ControlAction =
  | "pause"
  | "resume"
  | "finish"
  | "cancel"
  | "discard";

export type PopupRequest =
  | { type: "scan"; reqId: number }
  | { type: "highlight"; ids: string[]; selectedId: string | null }
  | { type: "locate"; id: string }
  | { type: "extract"; reqId: number; id: string }
  | { type: "cancel"; reqId: number }
  | { type: "select-mode" }
  | { type: "collect-start"; id: string }
  | { type: "collect-control"; action: ControlAction };

export interface TableMetaMessage {
  type: "table-meta";
  reqId: number;
  id: string;
  caption: string;
  headers: string[];
  rowCount: number;
  columnCount: number;
  notes: string[];
  pages: number;
}

export type PageMessage =
  | {
      type: "scan-result";
      reqId: number;
      tables: CandidateMeta[];
      selectedId: string | null;
      collection: CollectionStatus;
      page: PageInfo;
    }
  | { type: "progress"; reqId: number; done: number; total: number }
  | TableMetaMessage
  | { type: "table-chunk"; reqId: number; start: number; rows: string[][] }
  | { type: "table-done"; reqId: number; elapsedMs: number }
  | { type: "error"; reqId: number; message: string }
  | { type: "tables-changed" }
  | { type: "collection-status"; status: CollectionStatus };

/** Content script → background, used to save captures made on the page. */
export type SaveMessage =
  | {
      type: "save-begin";
      name: string;
      headers: string[];
      rowCount: number;
      pages: number;
      notes: string[];
      source: PageInfo;
    }
  | { type: "save-chunk"; rows: string[][] }
  | { type: "save-end" };

export type SaveReply =
  | { type: "saved"; id: string }
  | { type: "save-error"; message: string };

export interface OpenWorkspaceMessage {
  type: "open-workspace";
  captureId?: string;
}

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= MAX_ID;
const isReqId = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isString = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length <= max;
const isStrings = (value: unknown, maxItems: number, maxLength: number) =>
  Array.isArray(value) &&
  value.length <= maxItems &&
  value.every((item) => isString(item, maxLength));

export function isRows(value: unknown, width?: number): value is string[][] {
  if (!Array.isArray(value)) return false;
  for (const row of value) {
    if (!Array.isArray(row)) return false;
    if (width !== undefined && row.length !== width) return false;
    for (const cell of row) if (typeof cell !== "string") return false;
  }
  return true;
}

const ACTIONS: ControlAction[] = [
  "pause",
  "resume",
  "finish",
  "cancel",
  "discard",
];

export function parsePopupRequest(value: unknown): PopupRequest | null {
  if (!isObj(value) || typeof value.type !== "string") return null;
  switch (value.type) {
    case "scan":
      return isReqId(value.reqId) ? { type: "scan", reqId: value.reqId } : null;
    case "highlight":
      return isStrings(value.ids, MAX_IDS, MAX_ID) &&
        (value.selectedId === null || isId(value.selectedId))
        ? {
            type: "highlight",
            ids: value.ids as string[],
            selectedId: value.selectedId as string | null,
          }
        : null;
    case "locate":
      return isId(value.id) ? { type: "locate", id: value.id } : null;
    case "extract":
      return isReqId(value.reqId) && isId(value.id)
        ? { type: "extract", reqId: value.reqId, id: value.id }
        : null;
    case "cancel":
      return isReqId(value.reqId)
        ? { type: "cancel", reqId: value.reqId }
        : null;
    case "select-mode":
      return { type: "select-mode" };
    case "collect-start":
      return isId(value.id) ? { type: "collect-start", id: value.id } : null;
    case "collect-control":
      return ACTIONS.includes(value.action as ControlAction)
        ? { type: "collect-control", action: value.action as ControlAction }
        : null;
    default:
      return null;
  }
}

const KINDS: CandidateKind[] = ["data", "layout", "header-only"];
const STATES: CollectionState[] = [
  "idle",
  "picking",
  "ready",
  "running",
  "paused",
  "done",
];

function isCandidate(value: unknown): value is CandidateMeta {
  if (!isObj(value)) return false;
  return (
    isId(value.id) &&
    isCount(value.number) &&
    isString(value.name, 200) &&
    (value.source === "html" || value.source === "aria") &&
    isCount(value.rows) &&
    isCount(value.columns) &&
    isStrings(value.headers, 20, 200) &&
    Array.isArray(value.sample) &&
    value.sample.length <= 5 &&
    value.sample.every((row) => isStrings(row, 20, 200)) &&
    KINDS.includes(value.kind as CandidateKind) &&
    (value.reason === undefined || isString(value.reason, 200)) &&
    (value.virtualized === undefined ||
      (isObj(value.virtualized) &&
        isCount(value.virtualized.rendered) &&
        isCount(value.virtualized.total)))
  );
}

export function isCollectionStatus(value: unknown): value is CollectionStatus {
  return (
    isObj(value) &&
    STATES.includes(value.state as CollectionState) &&
    isCount(value.pages) &&
    isCount(value.rows) &&
    isString(value.tableName, 200) &&
    (value.message === undefined || isString(value.message, 500))
  );
}

/** Validates messages from the page; the page context is not trusted. */
export function parsePageMessage(value: unknown): PageMessage | null {
  if (!isObj(value) || typeof value.type !== "string") return null;
  switch (value.type) {
    case "scan-result":
      return isReqId(value.reqId) &&
        Array.isArray(value.tables) &&
        value.tables.length <= MAX_IDS &&
        value.tables.every(isCandidate) &&
        (value.selectedId === null || isId(value.selectedId)) &&
        isCollectionStatus(value.collection) &&
        isObj(value.page) &&
        isString(value.page.title, 1000) &&
        isString(value.page.url, 4096)
        ? (value as unknown as PageMessage)
        : null;
    case "progress":
      return isReqId(value.reqId) && isCount(value.done) && isCount(value.total)
        ? (value as unknown as PageMessage)
        : null;
    case "table-meta":
      return isReqId(value.reqId) &&
        isId(value.id) &&
        isString(value.caption, 10_000) &&
        isStrings(value.headers, 100_000, 1_000_000) &&
        isCount(value.rowCount) &&
        isCount(value.columnCount) &&
        (value.headers as string[]).length === value.columnCount &&
        isStrings(value.notes, 20, 1000) &&
        isCount(value.pages)
        ? (value as unknown as PageMessage)
        : null;
    case "table-chunk":
      return isReqId(value.reqId) && isCount(value.start) && isRows(value.rows)
        ? (value as unknown as PageMessage)
        : null;
    case "table-done":
      return isReqId(value.reqId) &&
        typeof value.elapsedMs === "number" &&
        value.elapsedMs >= 0
        ? (value as unknown as PageMessage)
        : null;
    case "error":
      return isReqId(value.reqId) && isString(value.message, 1000)
        ? (value as unknown as PageMessage)
        : null;
    case "tables-changed":
      return { type: "tables-changed" };
    case "collection-status":
      return isCollectionStatus(value.status)
        ? { type: "collection-status", status: value.status }
        : null;
    default:
      return null;
  }
}

export function parseSaveMessage(value: unknown): SaveMessage | null {
  if (!isObj(value) || typeof value.type !== "string") return null;
  if (value.type === "save-begin")
    return isString(value.name, 1000) &&
      isStrings(value.headers, 100_000, 1_000_000) &&
      isCount(value.rowCount) &&
      isCount(value.pages) &&
      isStrings(value.notes, 20, 1000) &&
      isObj(value.source) &&
      isString(value.source.title, 1000) &&
      isString(value.source.url, 4096)
      ? (value as unknown as SaveMessage)
      : null;
  if (value.type === "save-chunk")
    return isRows(value.rows) ? { type: "save-chunk", rows: value.rows } : null;
  if (value.type === "save-end") return { type: "save-end" };
  return null;
}

export function parseSaveReply(value: unknown): SaveReply | null {
  if (!isObj(value)) return null;
  if (value.type === "saved" && isId(value.id))
    return { type: "saved", id: value.id };
  if (value.type === "save-error" && isString(value.message, 1000))
    return { type: "save-error", message: value.message };
  return null;
}

export function parseOpenWorkspace(
  value: unknown,
): OpenWorkspaceMessage | null {
  if (!isObj(value) || value.type !== "open-workspace") return null;
  if (value.captureId !== undefined && !isId(value.captureId)) return null;
  return {
    type: "open-workspace",
    captureId: value.captureId as string | undefined,
  };
}

export function chunkSize(columns: number): number {
  return Math.max(1, Math.floor(CHUNK_CELLS / Math.max(1, columns)));
}
