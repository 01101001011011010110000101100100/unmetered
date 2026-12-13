import { toggleInspector } from "../src/page/main";

// Injected on demand into the active tab (activeTab + scripting) when the
// user clicks the toolbar button or presses the shortcut. Not a declared
// content script: it never runs on its own.
export default defineUnlistedScript(() => toggleInspector());
