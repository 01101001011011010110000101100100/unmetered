import { Badge, Button, SupportPrompt, useToast } from "@unmetered/ui";
import { Clock, FileText, Image as ImageIcon, Lock, X } from "lucide-react";
import { useEffect, useState } from "react";
import { formatBytes, plural } from "../core/format";
import { sniff } from "../core/sniff";
import { loadPrefs } from "../storage/prefs";
import {
  forgetRecent,
  getRecent,
  listRecent,
  type RecentSummary,
} from "../storage/recent";
import { navigate } from "./App";
import { DropZone, IMAGE_ACCEPT, PDF_ACCEPT } from "./components";
import { useDocs } from "./docs";
import { TOOLS, type ToolInfo } from "./tools/registry";

const GROUPS: ToolInfo["group"][] = [
  "Organize",
  "Optimize",
  "Convert",
  "Edit",
  "View",
];

export function useOpenFiles() {
  const { addFiles } = useDocs();
  const toast = useToast();
  return async (files: File[]) => {
    const { problems } = await addFiles(files);
    problems.forEach((p) => toast({ title: p, tone: "error" }));
  };
}

function RecentFiles() {
  const [items, setItems] = useState<RecentSummary[] | null>(null);
  const { addBytes } = useDocs();
  const toast = useToast();
  useEffect(() => {
    if (!loadPrefs().recentFiles) return;
    listRecent().then(setItems, () => setItems([]));
  }, []);
  if (!items || items.length === 0) return null;
  return (
    <section aria-labelledby="recent-heading" className="space-y-2">
      <h2
        id="recent-heading"
        className="text-[12px] font-semibold uppercase tracking-wide text-subtle"
      >
        Recent files on this device
      </h2>
      <ul className="divide-y divide-[var(--border)] rounded-xl border border-line bg-surface">
        {items.map((item) => (
          <li key={item.id} className="flex items-center gap-3 px-3 py-2">
            <Clock className="size-4 shrink-0 text-muted" aria-hidden="true" />
            <button
              type="button"
              className="min-w-0 flex-1 truncate text-left text-[13px] text-fg hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
              onClick={async () => {
                const file = await getRecent(item.id).catch(() => undefined);
                if (!file || sniff(file.bytes) !== "pdf") {
                  toast({
                    title: "That file is no longer available.",
                    tone: "error",
                  });
                  return;
                }
                await addBytes(file.name, file.bytes);
              }}
            >
              {item.name}
            </button>
            <span className="text-[12px] text-muted">
              {formatBytes(item.size)}
            </span>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`Forget ${item.name}`}
              onClick={async () => {
                await forgetRecent(item.id).catch(() => undefined);
                setItems(
                  (current) => current?.filter((c) => c.id !== item.id) ?? null,
                );
              }}
            >
              <X aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function OpenFiles() {
  const { docs, images, remove, removeImage, clearAll } = useDocs();
  if (docs.length === 0 && images.length === 0) return null;
  return (
    <section aria-labelledby="open-heading" className="space-y-2">
      <div className="flex items-center gap-2">
        <h2
          id="open-heading"
          className="text-[12px] font-semibold uppercase tracking-wide text-subtle"
        >
          Open files
        </h2>
        <span className="text-[12px] text-muted">· pick a tool below</span>
        <Button
          size="xs"
          variant="ghost"
          className="ml-auto"
          onClick={clearAll}
        >
          Close all
        </Button>
      </div>
      <ul className="flex flex-wrap gap-2" aria-label="Open files">
        {docs.map((doc) => (
          <li
            key={doc.id}
            className="flex max-w-full items-center gap-2 rounded-lg border border-line bg-surface py-1 pl-2.5 pr-1 text-[12.5px]"
          >
            {doc.encrypted || doc.status === "locked" ? (
              <Lock
                className="size-3.5 shrink-0 text-muted"
                aria-label="Encrypted"
              />
            ) : (
              <FileText
                className="size-3.5 shrink-0 text-muted"
                aria-hidden="true"
              />
            )}
            <span className="truncate" title={doc.name}>
              {doc.name}
            </span>
            {doc.status === "ready" && (
              <Badge>{plural(doc.pageCount, "page")}</Badge>
            )}
            {doc.status === "loading" && <Badge>Opening…</Badge>}
            {doc.status === "locked" && <Badge tone="warning">Password</Badge>}
            {doc.status === "error" && <Badge tone="danger">Can’t open</Badge>}
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={`Close ${doc.name}`}
              onClick={() => remove(doc.id)}
            >
              <X aria-hidden="true" />
            </Button>
          </li>
        ))}
        {images.map((image) => (
          <li
            key={image.id}
            className="flex max-w-full items-center gap-2 rounded-lg border border-line bg-surface py-1 pl-2.5 pr-1 text-[12.5px]"
          >
            <ImageIcon
              className="size-3.5 shrink-0 text-muted"
              aria-hidden="true"
            />
            <span className="truncate" title={image.name}>
              {image.name}
            </span>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={`Remove ${image.name}`}
              onClick={() => removeImage(image.id)}
            >
              <X aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Home() {
  const open = useOpenFiles();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[1080px] space-y-7 px-4 py-6 sm:px-6 sm:py-8">
        <div className="space-y-1.5">
          <h1 className="text-[22px] font-semibold tracking-tight text-fg">
            Every PDF tool. No limits, no uploads.
          </h1>
          <p className="max-w-[640px] text-[13.5px] text-muted">
            Merge, split, compress, convert, sign and edit PDFs right in your
            browser. Files stay on this device. There is no account, no daily
            cap and no file-size paywall.
          </p>
        </div>
        <SupportPrompt product="Unmetered PDF" />
        <DropZone
          title="Drop PDFs or images here"
          hint="Or choose files. PDFs open for every tool; images go to Images to PDF."
          accept={`${PDF_ACCEPT},${IMAGE_ACCEPT}`}
          onFiles={async (files) => {
            await open(files);
            if (files.every((f) => f.type.startsWith("image/")))
              navigate({ screen: "tool", tool: "images-to-pdf" });
          }}
        />
        <OpenFiles />
        {GROUPS.map((group) => (
          <section
            key={group}
            aria-labelledby={`group-${group}`}
            className="space-y-2.5"
          >
            <h2
              id={`group-${group}`}
              className="text-[12px] font-semibold uppercase tracking-wide text-subtle"
            >
              {group}
            </h2>
            <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {TOOLS.filter((t) => t.group === group).map((tool) => (
                <li key={tool.id}>
                  <a
                    href={`#/${tool.id}`}
                    data-tool={tool.id}
                    className="group flex h-full items-start gap-3 rounded-xl border border-line bg-surface p-3.5 transition-colors hover:border-line-strong hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                  >
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent-fg [&_svg]:size-[18px]">
                      <tool.icon aria-hidden="true" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[13.5px] font-semibold text-fg">
                        {tool.title}
                      </span>
                      <span className="mt-0.5 block text-[12.5px] text-muted">
                        {tool.description}
                      </span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <RecentFiles />
        <p className="border-t border-line pt-4 text-[12px] text-subtle">
          Unmetered PDF makes no network requests with your files. Scripts
          inside PDFs are never run, and saved files have them removed.
        </p>
      </div>
    </div>
  );
}
