// The toolbar button opens the app in a full tab, or focuses the tab that is
// already open. Neither needs a permission: runtime.getContexts lists this
// extension's own pages, and tabs.create/update work without "tabs".
const APP_PATH = "/app.html";

async function openApp() {
  const url = browser.runtime.getURL(APP_PATH);
  try {
    const contexts = await browser.runtime.getContexts({
      contextTypes: [browser.runtime.ContextType.TAB],
      documentUrls: [url],
    });
    const open = contexts.find((context) => context.tabId >= 0);
    if (open) {
      await browser.tabs.update(open.tabId, { active: true });
      if (open.windowId >= 0)
        await browser.windows.update(open.windowId, { focused: true });
      return;
    }
  } catch {
    // Fall through and open a new tab.
  }
  await browser.tabs.create({ url });
}

export default defineBackground(() => {
  browser.action.onClicked.addListener(() => void openApp());
});
