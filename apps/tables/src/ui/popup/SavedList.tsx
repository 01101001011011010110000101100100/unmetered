import { Button, EmptyState, Spinner } from "@unmetered/ui";
import { Bookmark, ChevronRight, ExternalLink } from "lucide-react";
import { formatDate, hostOf, plural } from "../lib/format";
import { useCaptures } from "../lib/useCaptures";

export function openWorkspaceTab(captureId?: string) {
  const url = browser.runtime.getURL("/workspace.html");
  void browser.tabs.create({
    url: captureId ? `${url}#${encodeURIComponent(captureId)}` : url,
  });
}

export function SavedList() {
  const { captures, error } = useCaptures();
  if (!captures)
    return (
      <div className="grid h-full place-items-center">
        <Spinner label="Loading saved tables" />
      </div>
    );
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-4">
        <h2 className="text-[12px] font-semibold">Saved on this device</h2>
        <span className="text-[12px] tabular text-subtle">
          {captures.length || ""}
        </span>
        <Button
          size="xs"
          variant="ghost"
          className="ml-auto"
          onClick={() => openWorkspaceTab()}
        >
          <ExternalLink aria-hidden="true" /> Open workspace
        </Button>
      </div>
      {error && (
        <p
          role="alert"
          className="border-b border-line bg-danger-soft px-4 py-2 text-[12px] text-danger"
        >
          {error}
        </p>
      )}
      {captures.length === 0 ? (
        <EmptyState
          icon={<Bookmark />}
          title="No saved tables yet"
          className="flex-1"
        >
          Use Save on a table to keep it here. Saved tables stay in this browser
          and can be edited and exported in the workspace.
        </EmptyState>
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {captures.map((capture) => (
            <li key={capture.id}>
              <button
                type="button"
                onClick={() => openWorkspaceTab(capture.id)}
                className="group flex w-full items-center gap-3 rounded-md px-3 py-2 text-left hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ring)]"
              >
                <Bookmark
                  className="size-4 shrink-0 text-subtle"
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span
                    className="block truncate text-[12.5px] font-medium"
                    dir="auto"
                  >
                    {capture.name}
                  </span>
                  <span className="block truncate text-[11.5px] tabular text-subtle">
                    {plural(capture.rowCount, "row")} × {capture.columnCount}
                    {capture.pages > 1
                      ? ` · ${plural(capture.pages, "page")}`
                      : ""}
                    {hostOf(capture.source.url)
                      ? ` · ${hostOf(capture.source.url)}`
                      : ""}{" "}
                    · {formatDate(capture.createdAt)}
                    {capture.edited ? " · Edited" : ""}
                  </span>
                </span>
                <ChevronRight
                  className="size-4 shrink-0 text-subtle opacity-0 group-hover:opacity-100"
                  aria-hidden="true"
                />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
