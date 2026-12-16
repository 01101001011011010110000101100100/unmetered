import {
  Button,
  EmptyState,
  Logo,
  Segmented,
  Spinner,
  SupportButton,
  SupportPrompt,
  Tip,
  recordSuccessfulUse,
  ToastProvider,
  TooltipProvider,
  useToast,
} from "@unmetered/ui";
import {
  Ban,
  Maximize2,
  RefreshCw,
  TableProperties,
  Unplug,
} from "lucide-react";
import { useEffect, useState } from "react";
import { saveCapture } from "../../storage/captures";
import { SettingsPanel } from "../SettingsPanel";
import { errorMessage, hostOf } from "../lib/format";
import { useTheme } from "../lib/hooks";
import { useCaptures } from "../lib/useCaptures";
import { CandidateList } from "./CandidateList";
import { Preview } from "./Preview";
import { SavedList, openWorkspaceTab } from "./SavedList";
import { usePageSession } from "./usePageSession";

type View = "page" | "saved" | "settings";

function PageView() {
  const session = usePageSession();
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<Record<string, string>>({});
  const { state, extraction, collection } = session;
  const tables = state.kind === "ready" ? state.tables : [];
  const selectedId = state.kind === "ready" ? state.selectedId : null;

  // With nothing found yet, rescan as soon as the page reports new tables.
  const nothingYet = state.kind === "ready" && state.tables.length === 0;
  useEffect(() => {
    if (nothingYet && session.changed) session.refresh();
  }, [nothingYet, session.changed]);

  // Show the previously selected table (or the collection) when reopening.
  useEffect(() => {
    if (state.kind !== "ready" || extraction) return;
    if (collection.state === "done" && collection.rows > 0)
      session.extract("collection");
    else if (
      state.selectedId &&
      state.tables.some((table) => table.id === state.selectedId)
    )
      session.extract(state.selectedId);
    else {
      const first = state.tables.find((table) => table.kind === "data");
      if (first) session.extract(first.id);
    }
    // Run once per scan result.
  }, [state]);

  if (state.kind === "connecting")
    return (
      <div
        className="flex h-full flex-col items-center justify-center gap-3"
        role="status"
      >
        <Spinner className="size-5" label="Scanning" />
        <p className="text-[13px] text-muted">
          Looking for tables on this page…
        </p>
      </div>
    );
  if (state.kind === "unavailable")
    return (
      <EmptyState
        icon={<Ban />}
        title={state.title}
        tone="error"
        className="h-full"
        action={
          state.retry && (
            <Button size="sm" onClick={session.refresh}>
              <RefreshCw aria-hidden="true" /> Try again
            </Button>
          )
        }
      >
        {state.message}
      </EmptyState>
    );
  if (state.kind === "disconnected")
    return (
      <EmptyState
        icon={<Unplug />}
        title="The page changed"
        className="h-full"
        action={
          <Button size="sm" variant="primary" onClick={session.refresh}>
            <RefreshCw aria-hidden="true" /> Scan again
          </Button>
        }
      >
        The page navigated or reloaded, so its tables need to be found again.
      </EmptyState>
    );
  const empty =
    !tables.length && !(collection.state === "done" && collection.rows);
  if (empty)
    return (
      <EmptyState
        icon={<TableProperties />}
        title="No tables found on this page"
        className="h-full"
        action={
          <>
            <Button size="sm" onClick={session.refresh}>
              <RefreshCw aria-hidden="true" /> Scan again
            </Button>
            <Button size="sm" onClick={session.selectOnPage}>
              Select on page
            </Button>
          </>
        }
      >
        Unmetered Tables looks for HTML tables and ARIA grids. If the page is
        still loading, wait a moment and scan again.
      </EmptyState>
    );

  const candidate = tables.find((table) => table.id === extraction?.id) ?? null;
  const save = async () => {
    if (
      extraction?.status !== "ready" ||
      !extraction.table ||
      state.kind !== "ready"
    )
      return;
    setSaving(true);
    try {
      const meta = await saveCapture({
        name:
          extraction.id === "collection"
            ? extraction.table.caption
            : (candidate?.name ?? "Table"),
        table: {
          headers: extraction.table.headers,
          rows: extraction.table.rows,
        },
        source: { url: state.page.url, title: state.page.title },
        pages: extraction.pages,
        notes: extraction.table.notes,
      });
      setSaved((current) => ({ ...current, [extraction.id]: meta.id }));
      void recordSuccessfulUse();
      toast({
        tone: "success",
        title: "Saved to workspace",
        description: "Stored in this browser only.",
        action: { label: "Open", onClick: () => openWorkspaceTab(meta.id) },
      });
    } catch (error) {
      toast({
        tone: "error",
        title: "Couldn't save this table",
        description: errorMessage(error, "Try again."),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex h-full min-h-0">
      <CandidateList
        tables={tables}
        selectedId={extraction?.id ?? selectedId}
        onSelect={session.extract}
        onRefresh={session.refresh}
        onSelectOnPage={session.selectOnPage}
        collection={collection}
        onCollection={(action) => {
          if (action !== "open") session.controlCollection(action);
        }}
        busy={false}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {session.changed && (
          <div
            className="flex shrink-0 items-center gap-2 border-b border-line bg-warning-soft px-3 py-1.5 text-[12px] text-warning"
            role="status"
          >
            Tables on the page changed.
            <Button
              size="xs"
              variant="ghost"
              className="ml-auto"
              onClick={session.refresh}
            >
              Scan again
            </Button>
          </div>
        )}
        <Preview
          extraction={extraction}
          candidate={candidate}
          onCancel={session.cancel}
          onRetry={() =>
            extraction ? session.extract(extraction.id) : session.refresh()
          }
          onSave={() => void save()}
          onCollect={() => candidate && session.collect(candidate.id)}
          saving={saving}
          savedId={extraction ? (saved[extraction.id] ?? null) : null}
          onOpenSaved={() =>
            extraction && openWorkspaceTab(saved[extraction.id])
          }
        />
      </div>
    </div>
  );
}

function Header({
  view,
  onView,
  host,
}: {
  view: View;
  onView: (view: View) => void;
  host: string;
}) {
  const { captures } = useCaptures();
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-panel px-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <Logo size={24} />
        <div className="min-w-0 leading-tight">
          <h1 className="text-[13px] font-semibold">Unmetered Tables</h1>
          <p className="truncate text-[11px] text-subtle" title={host}>
            {host || "Local table tools"}
          </p>
        </div>
      </div>
      <Segmented<View>
        className="ml-auto"
        label="Sections"
        value={view}
        onValueChange={onView}
        options={[
          { value: "page", label: "This page" },
          {
            value: "saved",
            label: (
              <>
                Saved
                {captures && captures.length > 0 && (
                  <span className="tabular text-subtle">{captures.length}</span>
                )}
              </>
            ),
          },
          { value: "settings", label: "Settings" },
        ]}
      />
      <SupportButton size="icon" className="-mr-2" />
      <Tip label="Open the full workspace in a tab">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Open workspace"
          onClick={() => openWorkspaceTab()}
        >
          <Maximize2 />
        </Button>
      </Tip>
    </header>
  );
}

export function PopupApp() {
  useTheme();
  const [view, setView] = useState<View>("page");
  const [host, setHost] = useState("");
  useEffect(() => {
    void browser.tabs
      .query({ active: true, currentWindow: true })
      .then(([tab]) => setHost(tab?.url ? hostOf(tab.url) : ""))
      .catch(() => undefined);
  }, []);
  return (
    <TooltipProvider>
      <ToastProvider>
        <div className="flex h-[560px] w-[800px] flex-col overflow-hidden bg-bg text-fg">
          <Header view={view} onView={setView} host={host} />
          <SupportPrompt product="Unmetered Tables" layout="bar" />
          <main className="min-h-0 flex-1">
            {/* The page view stays mounted so its connection and preview survive tab switches. */}
            <div className="h-full" hidden={view !== "page"}>
              <PageView />
            </div>
            {view === "saved" && <SavedList />}
            {view === "settings" && (
              <div className="h-full overflow-y-auto">
                <SettingsPanel />
              </div>
            )}
          </main>
        </div>
      </ToastProvider>
    </TooltipProvider>
  );
}
