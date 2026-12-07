import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Crosshair,
  ExternalLink,
  RefreshCw,
  Table2,
  Download,
  ChevronDown,
} from "lucide-react";
import {
  Button,
  ProductFooter,
  ProductHeader,
  SettingsSection,
  ThemeSelect,
} from "@unmetered/ui";
import { readTheme, saveTheme, type Theme } from "@unmetered/ui/theme";
import type { ExtractedTable } from "../../src/extraction";
import { serialize, type ExportFormat } from "../../src/export";
import { Workspace } from "../../src/Workspace";
import "../workspace/style.css";
import "./style.css";

function App() {
  const [page, setPage] = useState<"tables" | "workspace" | "settings">(
    "tables",
  );
  const [theme, setTheme] = useState<Theme>(() =>
    readTheme(window.localStorage),
  );
  const [saved, setSaved] = useState(true);
  const [tables, setTables] = useState<ExtractedTable[] | null>(null);
  const [selected, setSelected] = useState(0);
  const [state, setState] = useState("Finding tables on this page…");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  document.documentElement.dataset.theme = theme;
  async function scan() {
    setBusy(true);
    setError(false);
    setState("Finding tables on this page…");
    try {
      const [tab] = await browser.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (tab?.id === undefined)
        throw new Error(
          "No active tab found. Return to the page and reopen the extension.",
        );
      if (tab.url && !/^https?:\/\//i.test(tab.url))
        throw new Error("Open an HTTP or HTTPS page to find tables.");
      await browser.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["scan.js"],
      });
      const result = (await browser.tabs.sendMessage(tab.id, {
        type: "unmetered-scan",
      })) as ExtractedTable[];
      if (!Array.isArray(result))
        throw new Error(
          "The page returned an unexpected response. Reload it and try again.",
        );
      result.sort(
        (a, b) =>
          Number(a.rowCount === 0) - Number(b.rowCount === 0) ||
          b.rowCount * b.columnCount - a.rowCount * a.columnCount,
      );
      setTables(result);
      setSelected(0);
      setState(
        result.length
          ? `${result.length} ${result.length === 1 ? "table" : "tables"} found`
          : "No HTML tables found on this page.",
      );
    } catch (err) {
      setTables(null);
      setError(true);
      setState(
        err instanceof Error
          ? `Could not scan this page. ${err.message}`
          : "Could not scan this page. Reload it and try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void scan();
  }, []);
  async function selectOnPage() {
    try {
      const [tab] = await browser.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (tab?.id === undefined) throw new Error("No active page found.");
      await browser.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["scan.js"],
      });
      await browser.tabs.sendMessage(tab.id, { type: "unmetered-select" });
      window.close();
    } catch {
      setError(true);
      setState(
        "Could not start selection. Open a supported page and try again.",
      );
    }
  }
  function openWorkspace() {
    void browser.tabs.create({
      url: new URL("workspace.html", location.href).href,
    });
  }
  const table = tables?.[selected];
  async function capture() {
    if (!table) return;
    try {
      const existing = await browser.storage.local.get("captures");
      await browser.storage.local.set({
        captures: [
          ...(Array.isArray(existing.captures) ? existing.captures : []),
          table,
        ],
        selectedCapture: Array.isArray(existing.captures)
          ? existing.captures.length
          : 0,
      });
      setPage("workspace");
      setState("Saved to workspace.");
    } catch {
      setError(true);
      setState(
        "Could not save this table. Check available storage and try again.",
      );
    }
  }
  async function exportTable(format: ExportFormat, copy: boolean) {
    if (!table) return;
    try {
      const value = serialize(table, format);
      if (copy) await navigator.clipboard.writeText(value);
      else {
        const mime =
          format === "json"
            ? "application/json"
            : format === "csv"
              ? "text/csv"
              : "text/markdown";
        const url = URL.createObjectURL(
          new Blob([format === "csv" ? "\ufeff" : "", value], {
            type: `${mime};charset=utf-8`,
          }),
        );
        const link = document.createElement("a");
        link.href = url;
        link.download = `table.${format === "markdown" ? "md" : format}`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setError(false);
      setState(
        copy
          ? `${format.toUpperCase()} copied.`
          : `${format.toUpperCase()} download started.`,
      );
    } catch {
      setError(true);
      setState(
        `Could not ${copy ? "copy" : "export"} ${format.toUpperCase()}. Try again.`,
      );
    }
  }
  return (
    <div className="app">
      <ProductHeader name="Unmetered Tables" />
      <nav className="navigation" aria-label="Sections">
        {(
          [
            ["tables", "Tables"],
            ["workspace", "Workspace"],
            ["settings", "Settings"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-current={page === key ? "page" : undefined}
            onClick={() => setPage(key)}
          >
            {label}
          </button>
        ))}
        <button
          className="nav-expand"
          type="button"
          onClick={openWorkspace}
          title="Open expanded workspace"
          aria-label="Open expanded workspace"
        >
          <ExternalLink size={16} />
        </button>
      </nav>
      <main>
        {page === "workspace" && (
          <>
            {state === "Saved to workspace." && <p role="status">{state}</p>}
            <Workspace />
          </>
        )}
        {page === "tables" && (
          <section className="tables-view">
            <div className="section-heading">
              <div>
                <h2>Tables on this page</h2>
                <p className="subtle">Find, preview and save HTML tables.</p>
              </div>
              <div className="actions">
                <Button type="button" onClick={() => void selectOnPage()}>
                  <Crosshair size={15} /> Select on page
                </Button>
                <Button
                  size="icon"
                  type="button"
                  onClick={() => void scan()}
                  disabled={busy}
                  title="Refresh tables"
                  aria-label="Refresh tables"
                >
                  <RefreshCw size={16} />
                </Button>
              </div>
            </div>
            <p
              className={error ? "scan-status error" : "scan-status"}
              role={error ? "alert" : "status"}
            >
              {state}
            </p>
            {!busy && !table && (
              <div className="empty">
                <Table2 size={24} aria-hidden="true" />
                <strong>
                  {error ? "Page unavailable" : "No tables to preview"}
                </strong>
                <p>
                  {error
                    ? "Try another page or reload this one, then refresh."
                    : "Open a page containing an HTML table, then refresh."}
                </p>
                <Button type="button" onClick={() => void scan()}>
                  Try again
                </Button>
              </div>
            )}
            {table && !busy && (
              <div className="discovery">
                <div className="candidate-list" aria-label="Detected tables">
                  {tables?.map((item, index) => (
                    <button
                      type="button"
                      className="candidate"
                      aria-pressed={selected === index}
                      title={
                        item.caption ||
                        item.headers.find(Boolean) ||
                        `Table ${index + 1}`
                      }
                      onClick={() => setSelected(index)}
                      key={item.id}
                    >
                      <Table2 size={16} />
                      <span>
                        <strong>
                          {item.caption ||
                            item.headers.find(Boolean) ||
                            `Table ${index + 1}`}
                        </strong>
                        <small>
                          {item.rowCount.toLocaleString()} data rows ·{" "}
                          {item.columnCount} columns
                        </small>
                        {item.rowCount === 0 && (
                          <small>Header only; may be layout</small>
                        )}
                      </span>
                    </button>
                  ))}
                </div>
                <div className="details">
                  <div className="details-heading">
                    <div>
                      <strong
                        title={
                          table.caption ||
                          table.headers.find(Boolean) ||
                          `Table ${selected + 1}`
                        }
                      >
                        {table.caption ||
                          table.headers.find(Boolean) ||
                          `Table ${selected + 1}`}
                      </strong>
                      <p className="subtle">
                        {table.rowCount.toLocaleString()} data rows ·{" "}
                        {table.columnCount} columns
                      </p>
                    </div>
                    <Button type="button" onClick={() => void capture()}>
                      Save to workspace
                    </Button>
                  </div>
                  <div
                    className="preview"
                    tabIndex={0}
                    aria-label="Table preview"
                  >
                    {table.rowCount === 0 && (
                      <p className="subtle">
                        No data rows detected. This may be a navigation or
                        header-only table.
                      </p>
                    )}
                    <table>
                      <thead>
                        <tr>
                          {table.headers.slice(0, 20).map((header, index) => (
                            <th key={index}>
                              {header || `Column ${index + 1}`}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {table.rows.slice(0, 50).map((row, index) => (
                          <tr key={index}>
                            {row.slice(0, 20).map((cell, column) => (
                              <td key={column}>{cell}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="preview-footer">
                    <span>Preview: up to 50 rows and 20 columns</span>
                    <details
                      className="export-menu"
                      onBlur={(event) => {
                        if (!event.currentTarget.contains(event.relatedTarget))
                          event.currentTarget.open = false;
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          event.currentTarget.open = false;
                          event.currentTarget.querySelector("summary")?.focus();
                        }
                      }}
                    >
                      <summary>
                        <Download size={15} /> Export <ChevronDown size={15} />
                      </summary>
                      <div className="export-options">
                        {(["csv", "json", "markdown"] as const).map(
                          (format) => (
                            <div key={format}>
                              <button
                                type="button"
                                onClick={(event) => {
                                  event.currentTarget
                                    .closest("details")
                                    ?.removeAttribute("open");
                                  void exportTable(format, false);
                                }}
                              >
                                Download {format.toUpperCase()}
                              </button>
                              <button
                                type="button"
                                onClick={(event) => {
                                  event.currentTarget
                                    .closest("details")
                                    ?.removeAttribute("open");
                                  void exportTable(format, true);
                                }}
                              >
                                Copy as {format.toUpperCase()}
                              </button>
                            </div>
                          ),
                        )}
                      </div>
                    </details>
                  </div>
                </div>
              </div>
            )}
          </section>
        )}
        {page === "settings" && (
          <SettingsSection>
            <ThemeSelect
              value={theme}
              onChange={(next) => {
                setTheme(next);
                setSaved(saveTheme(window.localStorage, next));
              }}
            />
            {!saved && (
              <p role="alert">Your theme could not be saved on this device.</p>
            )}
          </SettingsSection>
        )}
      </main>
      <ProductFooter />
    </div>
  );
}
const root = document.getElementById("root");
if (!root) throw new Error("Popup root is missing");
createRoot(root).render(<App />);
