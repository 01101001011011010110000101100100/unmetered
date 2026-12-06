import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Table2 } from "lucide-react";
import {
  Badge,
  Card,
  ProductFooter,
  ProductHeader,
  SettingsSection,
  ThemeSelect,
  State,
} from "@unmetered/ui";
import { readTheme, saveTheme, type Theme } from "@unmetered/ui/theme";
import "./style.css";

function App() {
  const [theme, setTheme] = useState<Theme>(() =>
    readTheme(window.localStorage),
  );
  const [saved, setSaved] = useState(true);
  document.documentElement.dataset.theme = theme;
  return (
    <div className="app">
      <ProductHeader name="Unmetered Tables" />
      <main>
        <div className="section-heading">
          <h2>Tables</h2>
          <Badge>Coming soon</Badge>
        </div>
        <Card>
          <Table2 className="state-icon" size={20} aria-hidden="true" />
          <State kind="empty" title="Table tools are in development">
            Scanning and export are not available yet.
          </State>
        </Card>
        <SettingsSection>
          <ThemeSelect
            value={theme}
            onChange={(next) => {
              setTheme(next);
              setSaved(saveTheme(window.localStorage, next));
            }}
          />
          {!saved && (
            <p role="alert" className="error">
              Your theme could not be saved on this device.
            </p>
          )}
        </SettingsSection>
      </main>
      <ProductFooter />
    </div>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Popup root is missing");
createRoot(root).render(<App />);
