import { Download, Trash2 } from "lucide-react";
import { Badge, Button, Progress } from "./components";

/** What is on disk for a model. */
export interface ModelFiles {
  bytes: number;
  installed: boolean;
  /** Left over from an interrupted download. */
  partialBytes: number;
}

export interface ModelDownload {
  receivedBytes: number;
  cancelling: boolean;
}

export interface PcHardware {
  /** Empty when Windows does not report it. */
  cpu: string;
  threads: number;
  /** 0 when unknown. */
  memoryBytes: number;
  gpus: { name: string; dedicatedBytes: number }[];
  vulkan: boolean;
}

/** Decimal units, as used by download sites and the model publishers. */
export const size = (bytes: number) =>
  bytes >= 1e9
    ? `${(bytes / 1e9).toFixed(1)} GB`
    : `${Math.round(bytes / 1e6)} MB`;

/** Memory is sold in binary units. */
const memory = (bytes: number) => `${Math.round(bytes / 2 ** 30)} GB`;

/** The parts of this PC that decide how fast a model runs. */
export function ThisPc({ hardware }: { hardware: PcHardware }) {
  const { cpu, threads, memoryBytes, gpus, vulkan } = hardware;
  const graphics = gpus.map((g) =>
    // Built-in graphics share the PC's memory.
    g.dedicatedBytes >= 2 ** 30
      ? `${g.name} (${memory(g.dedicatedBytes)})`
      : g.name,
  );
  const parts = [
    cpu && `${cpu} (${threads} threads)`,
    memoryBytes > 0 && `${memory(memoryBytes)} memory`,
    ...(graphics.length ? graphics : ["no graphics card found"]),
  ];
  return (
    <p className="-mt-3 text-[12.5px] text-muted">
      <span className="font-medium text-fg">This PC:</span>{" "}
      {parts.filter(Boolean).join(" · ")}
      {gpus.length > 0 &&
        !vulkan &&
        ". The graphics driver has no Vulkan support, so the processor will be used."}
    </p>
  );
}

/** One model: what it is for, its files and the buttons for them. */
export function ModelCard({
  id,
  name,
  use,
  files,
  facts,
  note,
  recommended,
  included,
  download,
  failure,
  onDownload,
  onCancel,
  onDelete,
}: {
  /** Unique on the page. */
  id: string;
  name: string;
  use: string;
  files: ModelFiles;
  facts: string[];
  /** Something to know before the download. */
  note?: string;
  recommended?: boolean;
  /** Part of the app, so there is nothing to download or delete. */
  included?: boolean;
  /** Set while this model is downloading. */
  download?: ModelDownload;
  /** Why the last download ended early. */
  failure?: string;
  onDownload: () => void;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const { installed, partialBytes, bytes } = files;
  const titleId = `model-${id}`;

  return (
    <li
      aria-labelledby={titleId}
      className="rounded-lg border border-line bg-surface px-4 py-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 sm:flex-nowrap">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id={titleId} className="text-[14px] font-semibold">
              {name}
            </h2>
            {recommended && <Badge tone="accent">Recommended</Badge>}
            {installed && (
              <Badge>{included ? "Comes with the app" : "Installed"}</Badge>
            )}
          </div>
          <p className="mt-0.5 text-[12.5px] text-muted">{use}</p>
          <p className="tabular mt-1 text-[12px] text-subtle">
            {[
              // Otherwise the button says it.
              installed && size(bytes),
              ...facts,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {note && <p className="mt-1 text-[12px] text-warning">{note}</p>}
        </div>
        <div className="flex shrink-0 gap-2">
          {!installed && !download && partialBytes > 0 && (
            <Button
              size="sm"
              variant="ghost"
              aria-describedby={titleId}
              onClick={onDelete}
            >
              Discard
            </Button>
          )}
          {/* Stays the same element in every state, so it keeps keyboard
              focus. Cancel is elsewhere: a double click must not hit it. */}
          {!included && (
            <Button
              size="sm"
              variant={installed || download ? "secondary" : "primary"}
              aria-describedby={titleId}
              aria-disabled={download ? true : undefined}
              className={download && "opacity-45"}
              onClick={installed ? onDelete : download ? undefined : onDownload}
            >
              {installed ? (
                <>
                  <Trash2 aria-hidden="true" />
                  Delete
                </>
              ) : (
                <>
                  <Download aria-hidden="true" />
                  {download
                    ? "Downloading"
                    : partialBytes > 0
                      ? "Resume"
                      : `Download ${size(bytes)}`}
                </>
              )}
            </Button>
          )}
        </div>
      </div>

      {download && (
        <div className="mt-3 flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <Progress
              label={`Downloading ${name}`}
              value={download.receivedBytes / bytes}
            />
            <p className="tabular mt-1.5 text-[12px] text-muted">
              {download.cancelling
                ? "Cancelling"
                : download.receivedBytes >= bytes
                  ? "Checking the file"
                  : `${size(download.receivedBytes)} of ${size(bytes)}`}
            </p>
          </div>
          <Button
            size="sm"
            disabled={download.cancelling}
            aria-describedby={titleId}
            onClick={onCancel}
          >
            Cancel
          </Button>
        </div>
      )}
      {!download && !installed && partialBytes > 0 && (
        <p className="tabular mt-3 text-[12px] text-muted">
          {size(partialBytes)} of {size(bytes)} downloaded
        </p>
      )}
      {failure && !download && (
        <p role="alert" className="mt-2 text-[12.5px] text-danger">
          {failure}
        </p>
      )}
    </li>
  );
}
