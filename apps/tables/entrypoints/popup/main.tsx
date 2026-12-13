import { applyTheme, readTheme } from "@unmetered/ui/theme";
import { createRoot } from "react-dom/client";
import { PopupApp } from "../../src/ui/popup/PopupApp";
import "../../src/ui/app.css";

applyTheme(readTheme(window.localStorage));
const root = document.getElementById("root");
if (!root) throw new Error("Popup root is missing");
createRoot(root).render(<PopupApp />);
