/**
 * Messages from the extension's own pages (popup, options, blocked page) to
 * the service worker, which is the only writer of settings and rules. Every
 * message is validated here; the worker also checks the sender.
 */
import { MAX_INPUT_LENGTH, type EntryKind } from "./patterns";
import { MAX_PASSWORD } from "./password";
import type { ListName } from "./settings";

export type TimerAction = "start" | "pause" | "resume" | "skip" | "stop";

export interface SettingsPatch {
  alwaysBlock?: unknown;
  schedules?: unknown;
  timer?: unknown;
  friction?: unknown;
  showQuote?: unknown;
  recordStats?: unknown;
}

export type Request =
  | { type: "timer"; action: TimerAction }
  | { type: "addEntry"; list: ListName; input: string; kind?: EntryKind }
  | { type: "removeEntry"; list: ListName; id: string }
  | { type: "clearList"; list: ListName }
  | {
      type: "importList";
      list: ListName;
      text: string;
      mode: "merge" | "replace";
    }
  | { type: "addPreset"; id: string }
  | { type: "updateSettings"; patch: SettingsPatch }
  | { type: "describeBlock"; url: string }
  | { type: "beginUnblock"; url: string }
  | { type: "confirmUnblock"; token: string; phrase: string }
  | { type: "activeTab"; windowId?: number }
  | { type: "blockActiveTab"; windowId?: number }
  | { type: "setPassword"; current: string; next: string }
  | { type: "removePassword"; current: string }
  | { type: "unlock"; password: string }
  | { type: "relock" }
  | { type: "clearStats" }
  | { type: "previewSound" };

export type Response<T = Record<string, unknown>> =
  | ({ ok: true } & T)
  | { ok: false; error: string; code?: "locked" | "invalid" | "failed" };

const MAX_URL = 8_192;
const MAX_IMPORT_TEXT = 2 * 1024 * 1024 + 16;
const ID = /^[a-z0-9_-]{1,40}$/i;

const str = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length <= max;
const list = (value: unknown): value is ListName =>
  value === "block" || value === "allow";

export function parseRequest(raw: unknown): Request | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const m = raw as Record<string, unknown>;
  switch (m.type) {
    case "timer":
      return ["start", "pause", "resume", "skip", "stop"].includes(
        m.action as string,
      )
        ? { type: "timer", action: m.action as TimerAction }
        : null;
    case "addEntry":
      if (!list(m.list) || !str(m.input, MAX_INPUT_LENGTH)) return null;
      if (
        m.kind !== undefined &&
        !["domain", "path", "keyword"].includes(m.kind as string)
      )
        return null;
      return {
        type: "addEntry",
        list: m.list,
        input: m.input,
        kind: m.kind as EntryKind | undefined,
      };
    case "removeEntry":
      return list(m.list) && typeof m.id === "string" && ID.test(m.id)
        ? { type: "removeEntry", list: m.list, id: m.id }
        : null;
    case "clearList":
      return list(m.list) ? { type: "clearList", list: m.list } : null;
    case "importList":
      return list(m.list) &&
        str(m.text, MAX_IMPORT_TEXT) &&
        (m.mode === "merge" || m.mode === "replace")
        ? { type: "importList", list: m.list, text: m.text, mode: m.mode }
        : null;
    case "addPreset":
      return typeof m.id === "string" && ID.test(m.id)
        ? { type: "addPreset", id: m.id }
        : null;
    case "updateSettings": {
      const patch = m.patch;
      if (!patch || typeof patch !== "object" || Array.isArray(patch))
        return null;
      const allowed = [
        "alwaysBlock",
        "schedules",
        "timer",
        "friction",
        "showQuote",
        "recordStats",
      ];
      const keys = Object.keys(patch);
      if (keys.length === 0 || !keys.every((k) => allowed.includes(k)))
        return null;
      return { type: "updateSettings", patch: patch as SettingsPatch };
    }
    case "describeBlock":
    case "beginUnblock":
      return str(m.url, MAX_URL) ? { type: m.type, url: m.url } : null;
    case "confirmUnblock":
      return typeof m.token === "string" &&
        ID.test(m.token) &&
        str(m.phrase, 500)
        ? { type: "confirmUnblock", token: m.token, phrase: m.phrase }
        : null;
    case "setPassword":
      return str(m.current, MAX_PASSWORD) && str(m.next, MAX_PASSWORD * 2)
        ? { type: "setPassword", current: m.current, next: m.next }
        : null;
    case "removePassword":
      return str(m.current, MAX_PASSWORD)
        ? { type: "removePassword", current: m.current }
        : null;
    case "unlock":
      return str(m.password, MAX_PASSWORD * 2)
        ? { type: "unlock", password: m.password }
        : null;
    case "activeTab":
    case "blockActiveTab": {
      const windowId = m.windowId;
      if (
        windowId !== undefined &&
        !(Number.isInteger(windowId) && (windowId as number) >= 0)
      )
        return null;
      return { type: m.type, windowId: windowId as number | undefined };
    }
    case "relock":
    case "clearStats":
    case "previewSound":
      return { type: m.type };
    default:
      return null;
  }
}

/** Accept messages only from this extension's own pages (not content scripts or other extensions). */
export function isTrustedSender(
  sender: { id?: string; url?: string; tab?: unknown },
  extensionId: string,
  extensionOrigin: string,
): boolean {
  if (sender.id !== extensionId || typeof sender.url !== "string") return false;
  return sender.url.startsWith(`${extensionOrigin.replace(/\/$/, "")}/`);
}

/** Phrase comparison ignores case, surrounding space and repeated spaces. */
export function phraseMatches(typed: string, phrase: string): boolean {
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  return norm(typed) === norm(phrase) && norm(phrase).length > 0;
}
