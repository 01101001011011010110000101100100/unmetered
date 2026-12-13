import {
  handleOpenWorkspace,
  handleSavePort,
} from "../src/background/save-host";

export default defineBackground(() => {
  browser.runtime.onConnect.addListener(handleSavePort);
  browser.runtime.onMessage.addListener(handleOpenWorkspace);
});
