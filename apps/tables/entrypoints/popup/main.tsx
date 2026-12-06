import { createRoot } from "react-dom/client";
import "./style.css";

const root = document.getElementById("root");
if (!root) throw new Error("Popup root is missing");

createRoot(root).render(
  <main>
    <h1>Unmetered Tables</h1>
    <p>Table scanning and export are not available yet.</p>
  </main>,
);
