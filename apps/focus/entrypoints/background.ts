import { isTrustedSender, parseRequest } from "../src/core/messages";
import {
  handle,
  isTickAlarm,
  reconcile,
  redirectIfBlocked,
  toggleFocus,
} from "../src/background/engine";

export default defineBackground(() => {
  // Every wake-up recomputes rules, badge and alarm from storage.
  browser.runtime.onInstalled.addListener(() => void reconcile());
  browser.runtime.onStartup.addListener(() => void reconcile());
  browser.alarms.onAlarm.addListener((alarm) => {
    if (isTickAlarm(alarm.name)) void reconcile();
  });

  browser.runtime.onMessage.addListener((message: unknown, sender) => {
    // The offscreen document's own messages are not requests.
    if ((message as { target?: unknown } | null)?.target === "offscreen")
      return;
    if (
      !isTrustedSender(sender, browser.runtime.id, browser.runtime.getURL("/"))
    )
      return Promise.resolve({ ok: false, error: "Not allowed." });
    const request = parseRequest(message);
    if (!request)
      return Promise.resolve({
        ok: false,
        error: "Invalid request.",
        code: "invalid",
      });
    return handle(request).catch((error: unknown) => ({
      ok: false,
      error: error instanceof Error ? error.message : "Something went wrong.",
      code: "failed",
    }));
  });

  // Requests blocked by our rules end in an error; replace that page with ours.
  browser.webNavigation.onErrorOccurred.addListener((details) => {
    if (details.frameId === 0 && /ERR_BLOCKED_BY_CLIENT/.test(details.error))
      void redirectIfBlocked(details.tabId, details.url);
  });
  // Pages restored from the back/forward cache and single-page-app route
  // changes make no new request, so check them too.
  browser.webNavigation.onCommitted.addListener((details) => {
    if (details.frameId === 0)
      void redirectIfBlocked(details.tabId, details.url);
  });
  browser.webNavigation.onHistoryStateUpdated.addListener((details) => {
    if (details.frameId === 0)
      void redirectIfBlocked(details.tabId, details.url);
  });

  browser.commands.onCommand.addListener((command) => {
    if (command === "toggle-focus") void toggleFocus();
  });
  browser.notifications.onClicked.addListener((id) => {
    void browser.notifications.clear(id);
  });

  void reconcile();
});
