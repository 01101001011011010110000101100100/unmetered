import { Button, cn, Kbd, Progress } from "@unmetered/ui";
import {
  CircleAlert,
  CircleCheck,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Maximize2,
  Minus,
  MousePointerClick,
  Pipette,
  Settings as SettingsIcon,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { clampWidth, PANEL_WIDTH } from "../core/settings";
import type { Controller } from "../page/controller";
import type { Tab } from "../page/store";
import { ControllerContext, useController, useInspector } from "./context";
import { InspectLogo } from "./icons";
import { IconButton } from "./parts";
import { AssetsTab } from "./tabs/AssetsTab";
import { ColorsTab } from "./tabs/ColorsTab";
import { ContrastTab } from "./tabs/ContrastTab";
import { ElementTab } from "./tabs/ElementTab";
import { OverviewTab } from "./tabs/OverviewTab";
import { SettingsTab } from "./tabs/SettingsTab";
import { TypeTab } from "./tabs/TypeTab";

const TABS: { id: Exclude<Tab, "settings">; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "element", label: "Element" },
  { id: "colors", label: "Colors" },
  { id: "type", label: "Type" },
  { id: "assets", label: "Assets" },
  { id: "contrast", label: "Contrast" },
];

export function App({ controller }: { controller: Controller }) {
  return (
    <ControllerContext.Provider value={controller}>
      <Shell />
    </ControllerContext.Provider>
  );
}

function Shell() {
  const theme = useInspector((s) => s.theme);
  const side = useInspector((s) => s.settings.side);
  const minimized = useInspector((s) => s.minimized);
  return (
    <div className="um" data-theme={theme}>
      {minimized ? <Minimized side={side} /> : <Panel side={side} />}
    </div>
  );
}

function Minimized({ side }: { side: "left" | "right" }) {
  const controller = useController();
  const inspecting = useInspector((s) => s.inspecting);
  return (
    <div
      className={cn(
        "fixed bottom-4 flex items-center gap-1 rounded-full border border-line-strong bg-panel p-1 pl-1.5 shadow-[var(--panel-shadow)]",
        side === "left" ? "left-4" : "right-4",
      )}
    >
      <InspectLogo size={22} />
      <IconButton
        label={inspecting ? "Stop inspecting (Esc)" : "Inspect an element"}
        onClick={controller.toggleInspecting}
        className={cn(inspecting && "bg-accent-soft text-accent-fg")}
      >
        <Crosshair aria-hidden="true" />
      </IconButton>
      <IconButton
        label="Expand panel"
        onClick={() => controller.setMinimized(false)}
      >
        <Maximize2 aria-hidden="true" />
      </IconButton>
      <IconButton label="Close inspector" onClick={controller.destroy}>
        <X aria-hidden="true" />
      </IconButton>
    </div>
  );
}

function Panel({ side }: { side: "left" | "right" }) {
  const controller = useController();
  const tab = useInspector((s) => s.tab);
  const inspecting = useInspector((s) => s.inspecting);
  const host = useInspector((s) => s.scan.report?.host);
  const savedWidth = useInspector((s) => s.settings.width);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const width = dragWidth ?? savedWidth;
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [tab]);

  return (
    <aside
      aria-label="Unmetered Inspect"
      onKeyDown={(event) => {
        // Escape inside the panel: stop inspecting, then stop locating.
        // Menus and inputs that handle Escape themselves call preventDefault.
        if (event.key !== "Escape" || event.defaultPrevented) return;
        const state = controller.store.get();
        if (state.inspecting) controller.setInspecting(false);
        else if (state.locate) controller.clearLocate();
        else return;
        event.preventDefault();
      }}
      className={cn(
        "fixed top-2 bottom-2 flex max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-xl border border-line-strong bg-panel text-fg shadow-[var(--panel-shadow)]",
        side === "left" ? "left-2" : "right-2",
        dragWidth !== null && "select-none",
      )}
      style={{ width }}
    >
      <ResizeHandle
        side={side}
        width={width}
        onPreview={setDragWidth}
        onCommit={(next) => {
          setDragWidth(null);
          if (next !== savedWidth) controller.updateSettings({ width: next });
        }}
      />
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
        <InspectLogo size={26} />
        <div className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-[13px] font-semibold text-fg">
            Inspect
          </span>
          <span className="block truncate text-[11.5px] text-muted">
            {host || location.hostname || "This page"}
          </span>
        </div>
        <Button
          size="sm"
          variant={inspecting ? "primary" : "secondary"}
          onClick={controller.toggleInspecting}
          aria-pressed={inspecting}
          title={
            inspecting
              ? "Stop inspecting (Esc)"
              : "Hover and click elements on the page"
          }
        >
          <Crosshair aria-hidden="true" />
          {inspecting ? "Inspecting" : "Inspect"}
        </Button>
        <IconButton
          label="Pick a color from the screen"
          onClick={controller.pickColor}
        >
          <Pipette aria-hidden="true" />
        </IconButton>
        <IconButton
          label="Settings"
          onClick={() =>
            controller.setTab(tab === "settings" ? "overview" : "settings")
          }
          aria-pressed={tab === "settings"}
          className={cn(tab === "settings" && "bg-hover")}
        >
          <SettingsIcon aria-hidden="true" />
        </IconButton>
        <IconButton
          label="Minimize panel"
          onClick={() => controller.setMinimized(true)}
        >
          <Minus aria-hidden="true" />
        </IconButton>
        <IconButton label="Close inspector" onClick={controller.destroy}>
          <X aria-hidden="true" />
        </IconButton>
      </header>

      <nav
        aria-label="Sections"
        className="scrollbar-none flex shrink-0 gap-0.5 overflow-x-auto border-b border-line px-2"
      >
        {TABS.map((item) => (
          <TabButton
            key={item.id}
            id={item.id}
            label={item.label}
            active={tab === item.id}
          />
        ))}
      </nav>

      <LocateBar />
      <JobBar />

      <main
        ref={mainRef}
        className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        {tab === "overview" && <OverviewTab />}
        {tab === "element" && <ElementTab />}
        {tab === "colors" && <ColorsTab />}
        {tab === "type" && <TypeTab />}
        {tab === "assets" && <AssetsTab />}
        {tab === "contrast" && <ContrastTab />}
        {tab === "settings" && <SettingsTab />}
      </main>

      <footer className="flex h-8 shrink-0 items-center gap-2 border-t border-line px-3 text-[11px] text-subtle">
        {inspecting ? (
          <span className="flex items-center gap-1.5 truncate">
            <MousePointerClick className="size-3.5" aria-hidden="true" />
            Click to select · <Kbd>Alt</Kbd> measure · <Kbd>Esc</Kbd> stop
          </span>
        ) : (
          <span className="truncate">
            Processed on this device · Every feature free
          </span>
        )}
      </footer>
      <ToastView />
    </aside>
  );
}

/**
 * Drag (or focus and use arrow keys) on the panel's inner edge to resize.
 * Double-click resets. The width is saved on release, not on every move.
 */
function ResizeHandle({
  side,
  width,
  onPreview,
  onCommit,
}: {
  side: "left" | "right";
  width: number;
  onPreview: (width: number) => void;
  onCommit: (width: number) => void;
}) {
  const start = useRef<{ x: number; width: number } | null>(null);
  const latest = useRef(width);
  // Dragging toward the page widens the panel.
  const direction = side === "right" ? -1 : 1;
  const max = () =>
    Math.min(PANEL_WIDTH.max, Math.max(PANEL_WIDTH.min, innerWidth - 16));
  const fit = (value: number) => Math.min(max(), clampWidth(value));

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize panel"
      aria-valuemin={PANEL_WIDTH.min}
      aria-valuemax={max()}
      aria-valuenow={Math.round(width)}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = { x: event.clientX, width };
        latest.current = width;
      }}
      onPointerMove={(event) => {
        if (!start.current) return;
        latest.current = fit(
          start.current.width + (event.clientX - start.current.x) * direction,
        );
        onPreview(latest.current);
      }}
      onPointerUp={() => {
        if (!start.current) return;
        start.current = null;
        onCommit(latest.current);
      }}
      onPointerCancel={() => {
        if (!start.current) return;
        start.current = null;
        onCommit(latest.current);
      }}
      onDoubleClick={() => onCommit(PANEL_WIDTH.default)}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 80 : 20;
        let next: number | null = null;
        if (event.key === "ArrowLeft") next = width + step * direction * -1;
        else if (event.key === "ArrowRight") next = width + step * direction;
        else if (event.key === "Home") next = PANEL_WIDTH.min;
        else if (event.key === "End") next = max();
        else if (event.key === "Enter") next = PANEL_WIDTH.default;
        if (next === null) return;
        event.preventDefault();
        event.stopPropagation();
        onCommit(fit(next));
      }}
      className={cn(
        "group absolute top-0 bottom-0 z-20 flex w-2 cursor-ew-resize touch-none items-center justify-center outline-none",
        side === "right" ? "left-0" : "right-0",
      )}
    >
      <span
        aria-hidden="true"
        className="h-10 w-1 rounded-full bg-line-strong opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:bg-[var(--ring)] group-focus-visible:opacity-100 group-active:bg-[var(--accent)] group-active:opacity-100"
      />
    </div>
  );
}

function TabButton({
  id,
  label,
  active,
}: {
  id: Tab;
  label: string;
  active: boolean;
}) {
  const controller = useController();
  const badge = useInspector((s) => {
    if (id === "contrast")
      return (
        s.scan.report?.contrast.filter((c) => c.level === "Fail").length ?? 0
      );
    return 0;
  });
  return (
    <button
      type="button"
      onClick={() => controller.setTab(id)}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex h-10 shrink-0 grow items-center justify-center gap-1.5 px-2.5 text-[12.5px] font-medium transition-colors",
        active ? "text-fg" : "text-muted hover:text-fg",
      )}
    >
      {label}
      {badge > 0 && (
        <span
          className="rounded bg-danger-soft px-1 text-[10.5px] leading-4 font-semibold text-danger tabular"
          title={`${badge} failing`}
        >
          {badge > 99 ? "99+" : badge}
        </span>
      )}
      {active && (
        <span
          className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-[var(--accent)]"
          aria-hidden="true"
        />
      )}
    </button>
  );
}

function LocateBar() {
  const controller = useController();
  const locate = useInspector((s) => s.locate);
  if (!locate) return null;
  return (
    <div
      className="flex shrink-0 items-center gap-1 border-b border-line bg-surface px-3 py-1.5"
      role="status"
    >
      <Crosshair
        className="size-3.5 shrink-0 text-[#db2777]"
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1 text-[12px]">
        <span className="font-medium text-fg tabular">
          {locate.index + 1} of {locate.ids.length}
        </span>
        <span className="text-muted"> · {locate.title}</span>
        {locate.missing && (
          <span className="block text-[11px] text-warning">
            This instance is no longer on the page.
          </span>
        )}
      </div>
      <IconButton
        label="Previous instance"
        onClick={() => controller.stepLocate(-1)}
        disabled={locate.ids.length < 2}
      >
        <ChevronUp aria-hidden="true" />
      </IconButton>
      <IconButton
        label="Next instance"
        onClick={() => controller.stepLocate(1)}
        disabled={locate.ids.length < 2}
      >
        <ChevronDown aria-hidden="true" />
      </IconButton>
      <Button
        size="xs"
        variant="ghost"
        onClick={controller.inspectLocated}
        disabled={locate.missing}
      >
        Inspect
      </Button>
      <IconButton label="Stop locating" onClick={controller.clearLocate}>
        <X aria-hidden="true" />
      </IconButton>
    </div>
  );
}

function JobBar() {
  const controller = useController();
  const job = useInspector((s) => s.job);
  if (!job) return null;
  return (
    <div
      className="flex shrink-0 items-center gap-3 border-b border-line bg-surface px-3 py-2"
      role="status"
    >
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex text-[12px]">
          <span className="text-fg">{job.label}</span>
          <span className="ml-auto text-muted tabular">
            {job.done} / {job.total}
          </span>
        </div>
        <Progress
          value={job.total ? job.done / job.total : undefined}
          label={job.label}
        />
      </div>
      <Button size="xs" variant="ghost" onClick={controller.cancelJob}>
        Cancel
      </Button>
    </div>
  );
}

function ToastView() {
  const toast = useInspector((s) => s.toast);
  return (
    <div
      aria-live="polite"
      className="pointer-events-none absolute inset-x-3 bottom-11 flex justify-center"
    >
      {toast && (
        <div
          key={toast.id}
          role={toast.tone === "error" ? "alert" : "status"}
          className={cn(
            "animate-pop flex max-w-full items-center gap-2 rounded-lg border px-3 py-2 text-[12.5px] shadow-pop",
            toast.tone === "error"
              ? "border-[color-mix(in_srgb,var(--danger)_40%,transparent)] bg-surface text-danger"
              : "border-line-strong bg-surface text-fg",
          )}
        >
          {toast.tone === "error" ? (
            <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
          ) : (
            <CircleCheck
              className="size-4 shrink-0 text-accent-fg"
              aria-hidden="true"
            />
          )}
          <span className="min-w-0 break-words">{toast.message}</span>
        </div>
      )}
    </div>
  );
}
