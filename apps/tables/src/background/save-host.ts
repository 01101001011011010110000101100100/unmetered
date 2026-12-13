import type { TableData } from "../core/types";
import {
  SAVE_PORT,
  parseOpenWorkspace,
  parseSaveMessage,
  type SaveReply,
} from "../messaging/protocol";
import { saveCapture } from "../storage/captures";

type Port = ReturnType<typeof browser.runtime.connect>;
type Sender = Port["sender"];

/** Only this extension's own content scripts, on web pages, may save. */
function fromOwnContentScript(sender: Sender): boolean {
  return (
    !!sender &&
    sender.id === browser.runtime.id &&
    typeof sender.tab?.id === "number" &&
    typeof sender.url === "string" &&
    /^https?:|^file:/i.test(sender.url)
  );
}

/** Rows a single on-page save may contain (resource guard, not a product cap). */
const MAX_SAVE_CELLS = 5_000_000;

export function handleSavePort(port: Port): void {
  if (port.name !== SAVE_PORT) return;
  if (!fromOwnContentScript(port.sender)) {
    port.disconnect();
    return;
  }
  let begin: Extract<
    ReturnType<typeof parseSaveMessage>,
    { type: "save-begin" }
  > | null = null;
  let rows: string[][] = [];
  let done = false;
  const reply = (message: SaveReply) => {
    try {
      port.postMessage(message);
    } catch {
      /* The page went away. */
    }
  };
  const fail = (message: string) => {
    done = true;
    rows = [];
    reply({ type: "save-error", message });
  };
  port.onMessage.addListener((raw: unknown) => {
    if (done) return;
    const message = parseSaveMessage(raw);
    if (!message) return fail("The extension received malformed table data.");
    if (message.type === "save-begin") {
      if (begin) return fail("Unexpected save request.");
      if (
        message.rowCount * Math.max(1, message.headers.length) >
        MAX_SAVE_CELLS
      )
        return fail(
          "This table is larger than the 5,000,000-cell safety limit.",
        );
      begin = message;
      return;
    }
    if (!begin) return fail("Unexpected save request.");
    if (message.type === "save-chunk") {
      const width = begin.headers.length;
      if (message.rows.some((row) => row.length !== width))
        return fail("The extension received malformed table data.");
      rows.push(...message.rows);
      if (rows.length > begin.rowCount)
        return fail("The extension received too many rows.");
      return;
    }
    if (rows.length !== begin.rowCount)
      return fail("The table transfer was incomplete. Try again.");
    done = true;
    const table: TableData = { headers: begin.headers, rows };
    const source = {
      url: port.sender?.url ?? begin.source.url,
      title: begin.source.title,
    };
    saveCapture({
      name: begin.name,
      table,
      source,
      pages: begin.pages,
      notes: begin.notes,
    })
      .then((meta) => reply({ type: "saved", id: meta.id }))
      .catch((error: unknown) =>
        reply({
          type: "save-error",
          message:
            error instanceof Error
              ? error.message
              : "Could not save this table.",
        }),
      );
  });
}

export function handleOpenWorkspace(raw: unknown, sender: Sender): undefined {
  const message = parseOpenWorkspace(raw);
  if (!message || !fromOwnContentScript(sender)) return undefined;
  const url = browser.runtime.getURL("/workspace.html");
  void browser.tabs.create({
    url: message.captureId
      ? `${url}#${encodeURIComponent(message.captureId)}`
      : url,
    index:
      typeof sender?.tab?.index === "number" ? sender.tab.index + 1 : undefined,
  });
  return undefined;
}
