import { Button, Input, Select } from "@unmetered/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ExtractedTable } from "./extraction";

export function Workspace() {
  const [tables, setTables] = useState<ExtractedTable[]>([]);
  const [selected, setSelected] = useState(0);
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const gridRef = useRef<HTMLDivElement>(null);
  function resetScroll() {
    if (gridRef.current) gridRef.current.scrollTop = 0;
    setOffset(0);
  }
  const [message, setMessage] = useState("Loading captured tables...");
  useEffect(() => {
    let active = true;
    let receivedUpdate = false;
    const update = (
      changes: Record<string, { newValue?: unknown }>,
      area: string,
    ) => {
      if (area !== "local" || !("captures" in changes)) return;
      receivedUpdate = true;
      const captures = changes.captures.newValue;
      setTables(Array.isArray(captures) ? (captures as ExtractedTable[]) : []);
      setSelected((previous) =>
        Math.min(
          typeof changes.selectedCapture?.newValue === "number"
            ? Math.max(0, changes.selectedCapture.newValue)
            : previous,
          Math.max(0, Array.isArray(captures) ? captures.length - 1 : 0),
        ),
      );
      setMessage("");
      resetScroll();
    };
    browser.storage.onChanged.addListener(update);
    void browser.storage.local
      .get(["captures", "selectedCapture"])
      .then((data) => {
        if (!active || receivedUpdate) return;
        if (Array.isArray(data.captures)) {
          setTables(data.captures as ExtractedTable[]);
          if (typeof data.selectedCapture === "number")
            setSelected(
              Math.min(
                Math.max(0, data.selectedCapture),
                Math.max(0, data.captures.length - 1),
              ),
            );
        }
        setMessage("");
      })
      .catch(() => {
        if (active && !receivedUpdate)
          setMessage("Could not load captured tables.");
      });
    return () => {
      active = false;
      browser.storage.onChanged.removeListener(update);
    };
  }, []);
  const table = tables[selected];
  const rows = useMemo(() => {
    const needle = query.toLocaleLowerCase();
    return (table?.rows ?? [])
      .map((cells, index) => ({ cells, index }))
      .filter(
        (row) =>
          !needle ||
          row.cells.some((cell) => cell.toLocaleLowerCase().includes(needle)),
      );
  }, [table, query]);
  const start = Math.max(0, Math.floor(offset / 36) - 5);
  const end = Math.min(rows.length, start + 50);
  return (
    <section className="workspace">
      <header>
        <div>
          <h1>Unmetered Tables</h1>
          <p>Captured tables stay on this device.</p>
        </div>
        <div>
          {location.pathname.endsWith("popup.html") && (
            <Button
              type="button"
              onClick={() => {
                void browser.tabs.create({
                  url: new URL("workspace.html", location.href).href,
                });
              }}
            >
              Expand workspace
            </Button>
          )}
          <Button
            type="button"
            onClick={() => {
              void browser.storage.local
                .remove("captures")
                .then(() => {
                  setTables([]);
                  setSelected(0);
                })
                .catch(() =>
                  setMessage("Could not clear captures. Try again."),
                );
            }}
          >
            Clear captures
          </Button>
        </div>
      </header>
      {message && <p role="status">{message}</p>}
      {table && (
        <p role="status">
          Saved to workspace. Your tables stay on this device.
        </p>
      )}
      {!table && !message ? (
        <p>
          No captured tables yet. Open the extension on a page and capture a
          table.
        </p>
      ) : table ? (
        <>
          <section className="toolbar">
            <label>
              Table{" "}
              <Select
                value={selected}
                onChange={(e) => {
                  setSelected(Number(e.target.value));
                  resetScroll();
                  void browser.storage.local.set({
                    selectedCapture: Number(e.target.value),
                  });
                }}
              >
                {tables.map((item, i) => (
                  <option key={i} value={i}>
                    {item.caption || `Table ${i + 1}`} ({item.rowCount} rows)
                  </option>
                ))}
              </Select>
            </label>
            <label>
              Search{" "}
              <Input
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  resetScroll();
                }}
                placeholder="Search cells"
              />
            </label>
            <span>
              {rows.length} of {table.rowCount} rows · {table.columnCount}{" "}
              columns
            </span>
          </section>
          <div
            className="grid"
            ref={gridRef}
            tabIndex={0}
            onScroll={(e) => setOffset(e.currentTarget.scrollTop)}
          >
            <table>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  {table.headers.map((header, i) => (
                    <th scope="col" key={i}>
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr
                  className="spacer"
                  aria-hidden="true"
                  style={{ height: start * 36 }}
                >
                  <td colSpan={table.columnCount + 1} />
                </tr>
                {rows.slice(start, end).map((row) => (
                  <tr key={row.index}>
                    <th scope="row">{row.index + 1}</th>
                    {row.cells.map((cell, i) => (
                      <td key={i}>{cell}</td>
                    ))}
                  </tr>
                ))}
                <tr
                  aria-hidden="true"
                  className="spacer"
                  style={{ height: (rows.length - end) * 36 }}
                >
                  <td colSpan={table.columnCount + 1} />
                </tr>
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </section>
  );
}
