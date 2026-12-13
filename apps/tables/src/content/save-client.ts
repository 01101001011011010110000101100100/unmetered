import type { TableData } from "../core/types";
import {
  SAVE_PORT,
  chunkSize,
  parseSaveReply,
  type SaveMessage,
} from "../messaging/protocol";
import { yieldToEventLoop } from "../core/yield";

/**
 * Saves a capture from the page via the extension's background worker, which
 * owns the extension's IndexedDB. Data is streamed in bounded chunks.
 */
export function saveFromPage(
  table: TableData,
  details: { name: string; pages: number; notes: string[] },
): Promise<string> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const port = browser.runtime.connect({ name: SAVE_PORT });
    const finish = (error?: Error, id?: string) => {
      if (settled) return;
      settled = true;
      port.disconnect();
      if (error) reject(error);
      else resolve(id as string);
    };
    port.onMessage.addListener((message: unknown) => {
      const reply = parseSaveReply(message);
      if (!reply) return;
      if (reply.type === "saved") finish(undefined, reply.id);
      else finish(new Error(reply.message));
    });
    port.onDisconnect.addListener(() =>
      finish(new Error("The extension was reloaded or closed. Try again.")),
    );
    void (async () => {
      try {
        const send = (message: SaveMessage) => port.postMessage(message);
        send({
          type: "save-begin",
          name: details.name,
          headers: table.headers,
          rowCount: table.rows.length,
          pages: details.pages,
          notes: details.notes,
          source: { title: document.title, url: location.href },
        });
        const size = chunkSize(table.headers.length);
        for (let start = 0; start < table.rows.length; start += size) {
          if (settled) return;
          send({
            type: "save-chunk",
            rows: table.rows.slice(start, start + size),
          });
          await yieldToEventLoop();
        }
        if (!settled) send({ type: "save-end" });
      } catch {
        finish(
          new Error("Could not send the table to the extension. Try again."),
        );
      }
    })();
  });
}

export function openWorkspace(captureId?: string): void {
  void browser.runtime
    .sendMessage({ type: "open-workspace", captureId })
    .catch(() => undefined);
}
