import { applyTheme, readTheme } from "@unmetered/ui/theme";
import { createRoot } from "react-dom/client";
import { Options } from "../../src/ui/options/Options";
import "../../src/ui/app.css";

applyTheme(readTheme(window.localStorage));
const root = document.getElementById("root");
if (!root) throw new Error("Options root is missing");
createRoot(root).render(<Options />);
