import { applyTheme, readTheme } from "@unmetered/ui/theme";
import { createRoot } from "react-dom/client";
import { WorkspaceApp } from "../../src/ui/workspace/WorkspaceApp";
import "../../src/ui/app.css";

applyTheme(readTheme(window.localStorage));
const root = document.getElementById("root");
if (!root) throw new Error("Workspace root is missing");
createRoot(root).render(<WorkspaceApp />);
