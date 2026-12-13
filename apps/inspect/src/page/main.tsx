import { createRoot } from "react-dom/client";
import css from "../ui/panel.css?inline";
import { App } from "../ui/App";
import { createController, type Controller } from "./controller";
import { mountHost } from "./host";

const INSTANCE = Symbol.for("unmetered-inspect.instance");
type Global = typeof globalThis & { [INSTANCE]?: Controller };

/**
 * Toolbar click → background injects this script. The first run opens the
 * inspector; the next run on the same page closes it and removes everything.
 */
export function toggleInspector(): "opened" | "closed" | "unavailable" {
  const global = globalThis as Global;
  const existing = global[INSTANCE];
  if (existing) {
    existing.destroy();
    return "closed";
  }
  if (
    !document.documentElement ||
    !(document.documentElement instanceof HTMLElement)
  )
    return "unavailable";
  const mount = mountHost(css);
  const root = createRoot(mount.appRoot);
  const controller = createController(mount, () => {
    root.unmount();
    mount.host.remove();
    delete global[INSTANCE];
  });
  global[INSTANCE] = controller;
  root.render(<App controller={controller} />);
  return "opened";
}
