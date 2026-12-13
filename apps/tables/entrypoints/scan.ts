import { installAgent } from "../src/content/agent";

// Injected on demand into the active tab (activeTab + scripting). Not a
// declared content script: it never runs unless the user opens the extension.
export default defineUnlistedScript(() => {
  installAgent();
});
