import { downloadPath, parseDownloadRequest } from "../src/core/messages";

const SCRIPT = "/inspector.js";
const UNSUPPORTED = "unsupported.html";

async function inject(tabId: number): Promise<boolean> {
  try {
    await browser.scripting.executeScript({
      target: { tabId },
      files: [SCRIPT],
    });
    return true;
  } catch {
    return false;
  }
}

/** Chrome pages, the Web Store and similar cannot be scripted: explain why. */
async function explain(tabId: number) {
  await browser.action
    .setPopup({ tabId, popup: UNSUPPORTED })
    .catch(() => undefined);
  await browser.action.openPopup?.().catch(() => undefined);
}

export default defineBackground(() => {
  // Fires for toolbar clicks and the Alt+Shift+C shortcut (_execute_action)
  // while no popup is set for the tab; both grant activeTab.
  browser.action.onClicked.addListener((tab) => {
    if (tab.id === undefined) return;
    const tabId = tab.id;
    void inject(tabId).then((ok) => (ok ? undefined : explain(tabId)));
  });

  // Asset downloads requested by our own inspector script.
  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== browser.runtime.id || !sender.tab || sender.frameId !== 0)
      return false;
    const request = parseDownloadRequest(message);
    if (!request) return false;
    let host = "page";
    try {
      host = new URL(sender.tab.url ?? sender.url ?? "").hostname || "page";
    } catch {
      // keep default
    }
    browser.downloads
      .download({
        url: request.url,
        filename: downloadPath(host, request.filename),
        conflictAction: "uniquify",
        saveAs: false,
      })
      .then(
        () => sendResponse({ ok: true }),
        () => sendResponse({ ok: false }),
      );
    return true;
  });
});
