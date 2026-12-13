import { applyTheme, readTheme } from "@unmetered/ui/theme";
import { createRoot } from "react-dom/client";
import { Unsupported } from "../../src/ui/Unsupported";
import "../../src/ui/popup.css";

applyTheme(readTheme(window.localStorage));

// This popup is set only for tabs where injection failed. Opening it is a new
// toolbar click (activeTab granted), so retry first: if the tab now holds a
// normal page, open the inspector there and remove this popup.
async function retry(): Promise<boolean> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) return false;
  try {
    await browser.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["/inspector.js"],
    });
    await browser.action.setPopup({ tabId: tab.id, popup: "" });
    return true;
  } catch {
    return false;
  }
}

void retry().then((ok) => {
  if (ok) {
    window.close();
    return;
  }
  const root = document.getElementById("root");
  if (root) createRoot(root).render(<Unsupported />);
});
