import {
  Button,
  cn,
  SupportButton,
  ToastProvider,
  TooltipProvider,
  useToast,
} from "@unmetered/ui";
import { ArrowLeft, Settings as SettingsIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { PdfMark } from "./brand";
import { DocsProvider, useDocs } from "./docs";
import { Home } from "./Home";
import { Settings } from "./Settings";
import { CompressTool } from "./tools/CompressTool";
import { EditTool } from "./tools/EditTool";
import { FormsTool } from "./tools/FormsTool";
import { ImagesToPdfTool } from "./tools/ImagesToPdfTool";
import { MetadataTool } from "./tools/MetadataTool";
import { OrganizeTool } from "./tools/OrganizeTool";
import { PageNumbersTool } from "./tools/PageNumbersTool";
import { PdfToImagesTool } from "./tools/PdfToImagesTool";
import { SplitTool } from "./tools/SplitTool";
import { ViewerTool } from "./tools/ViewerTool";
import { WatermarkTool } from "./tools/WatermarkTool";
import { TOOL_IDS, toolInfo, type ToolId } from "./tools/registry";

export type Route =
  | { screen: "home" }
  | { screen: "settings" }
  | { screen: "tool"; tool: ToolId };

function parseRoute(hash: string): Route {
  const name = hash.replace(/^#\/?/, "");
  if (name === "settings") return { screen: "settings" };
  if (TOOL_IDS.has(name)) return { screen: "tool", tool: name as ToolId };
  return { screen: "home" };
}

export function navigate(route: Route) {
  const hash =
    route.screen === "home"
      ? ""
      : route.screen === "settings"
        ? "#/settings"
        : `#/${route.tool}`;
  if (location.hash !== hash) location.hash = hash;
  if (!hash) history.replaceState(null, "", location.pathname);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseRoute(location.hash));
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

function ToolScreen({ tool }: { tool: ToolId }) {
  switch (tool) {
    case "merge":
      return <OrganizeTool mode="merge" />;
    case "organize":
      return <OrganizeTool mode="organize" />;
    case "split":
      return <SplitTool />;
    case "images-to-pdf":
      return <ImagesToPdfTool />;
    case "pdf-to-images":
      return <PdfToImagesTool />;
    case "compress":
      return <CompressTool />;
    case "edit":
      return <EditTool />;
    case "forms":
      return <FormsTool />;
    case "watermark":
      return <WatermarkTool />;
    case "page-numbers":
      return <PageNumbersTool />;
    case "metadata":
      return <MetadataTool />;
    case "view":
      return <ViewerTool />;
  }
}

/** Files dropped anywhere outside a drop zone are opened, not navigated to. */
function useWindowDrop() {
  const { addFiles } = useDocs();
  const toast = useToast();
  useEffect(() => {
    const over = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    const drop = (event: DragEvent) => {
      if (!event.dataTransfer?.files.length) return;
      event.preventDefault();
      void addFiles(event.dataTransfer.files).then(({ problems }) =>
        problems.forEach((p) => toast({ title: p, tone: "error" })),
      );
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, [addFiles, toast]);
}

function Shell() {
  const route = useRoute();
  useWindowDrop();
  const title =
    route.screen === "tool"
      ? toolInfo(route.tool).title
      : route.screen === "settings"
        ? "Settings"
        : null;
  useEffect(() => {
    document.title = title ? `${title} · Unmetered PDF` : "Unmetered PDF";
  }, [title]);
  const goHome = useCallback(() => navigate({ screen: "home" }), []);
  return (
    <div className="flex h-full flex-col bg-bg text-fg">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line bg-panel px-4">
        {title ? (
          <Button
            variant="ghost"
            size="icon"
            aria-label="All tools"
            title="All tools"
            onClick={goHome}
          >
            <ArrowLeft aria-hidden="true" />
          </Button>
        ) : null}
        <a
          href="#"
          onClick={(event) => {
            event.preventDefault();
            goHome();
          }}
          className="flex items-center gap-2.5 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
        >
          <PdfMark size={28} />
          <span className="leading-tight">
            <span className="block text-[10px] font-semibold tracking-[0.08em] text-subtle">
              UNMETERED LABS
            </span>
            <span className="block text-[14px] font-semibold">
              Unmetered PDF
            </span>
          </span>
        </a>
        {title && (
          <>
            <span aria-hidden="true" className="text-subtle">
              /
            </span>
            <h1 className="truncate text-[14px] font-semibold">{title}</h1>
          </>
        )}
        <span className="ml-auto hidden text-[12px] text-subtle sm:inline">
          No uploads · processed on this device
        </span>
        <SupportButton size="icon" className="ml-auto sm:ml-0" />
        <Button
          variant="ghost"
          size="icon"
          aria-label="Settings"
          title="Settings"
          className={cn(route.screen === "settings" && "bg-hover")}
          onClick={() => navigate({ screen: "settings" })}
        >
          <SettingsIcon aria-hidden="true" />
        </Button>
      </header>
      <main className="flex min-h-0 flex-1 flex-col">
        {route.screen === "tool" ? (
          <ToolScreen key={route.tool} tool={route.tool} />
        ) : route.screen === "settings" ? (
          <Settings />
        ) : (
          <Home />
        )}
      </main>
    </div>
  );
}

export function App() {
  return (
    <TooltipProvider>
      <ToastProvider>
        <DocsProvider>
          <Shell />
        </DocsProvider>
      </ToastProvider>
    </TooltipProvider>
  );
}
