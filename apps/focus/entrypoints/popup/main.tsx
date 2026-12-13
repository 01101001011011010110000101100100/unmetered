import { applyTheme, readTheme } from "@unmetered/ui/theme";
import { createRoot } from "react-dom/client";
import { Popup } from "../../src/ui/Popup";
import "../../src/ui/app.css";

applyTheme(readTheme(window.localStorage));
const root = document.getElementById("root");
if (!root) throw new Error("Popup root is missing");
createRoot(root).render(<Popup />);
