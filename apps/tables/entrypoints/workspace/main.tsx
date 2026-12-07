import { createRoot } from "react-dom/client";
import { readTheme } from "@unmetered/ui/theme";
import { Workspace } from "../../src/Workspace";
import "./style.css";
document.documentElement.dataset.theme = readTheme(localStorage);
const root = document.getElementById("root");
if (!root) throw new Error("Missing root");
createRoot(root).render(<Workspace />);
