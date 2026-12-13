import { applyTheme, readTheme } from "@unmetered/ui/theme";
import { createRoot } from "react-dom/client";
import { App } from "../../src/ui/App";
import "../../src/ui/app.css";

applyTheme(readTheme(window.localStorage));
const root = document.getElementById("root");
if (!root) throw new Error("App root is missing");
createRoot(root).render(<App />);
