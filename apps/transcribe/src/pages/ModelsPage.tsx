import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Progress,
  Spinner,
  useToast,
} from "@unmetered/ui";
import { CircleAlert, Download, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  cancelDownload,
  deleteModel,
  downloadModel,
  errorText,
  getHardware,
  getModels,
  type Hardware,
  type Item,
  type Model,
  type Models,
} from "../api";
import { size, TIERS } from "../labels";

const POLL_MS = 400;
const SPEAKERS = {
  name: "Speaker labels",
  use: "Tells the people in a recording apart. Optional, for conversations.",
};
const about = (item: Item) => (item === "speakers" ? SPEAKERS : TIERS[item]);
const all = ({ models, speakers }: Models) => [
  ...models.map((m) => ({ ...m, item: m.tier as Item })),
  { ...speakers, item: "speakers" as Item },
];

/** Memory is sold in binary units. */
const memory = (bytes: number) => `${Math.round(bytes / 2 ** 30)} GB`;

export function ModelsPage() {
  const toast = useToast();
  const [models, setModels] = useState<Models>();
  const [loadError, setLoadError] = useState<string>();
  const [hardware, setHardware] = useState<Hardware>();
  const [deleting, setDeleting] = useState<Item>();
  const downloading = models?.download?.item;

  const refresh = useCallback(
    () => getModels().then(setModels, (e) => setLoadError(errorText(e))),
    [],
  );
  useEffect(() => {
    void refresh();
    // Without this the page only lacks the recommendation.
    getHardware().then(setHardware, () => undefined);
  }, [refresh]);

  useEffect(() => {
    if (!downloading) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [downloading, refresh]);

  // Announce the end of a download. A failure is shown on the model itself.
  const previous = useRef(downloading);
  useEffect(() => {
    const ended = previous.current;
    previous.current = downloading;
    if (!ended || ended === downloading) return;
    if (models && all(models).some((m) => m.item === ended && m.installed))
      toast({ tone: "success", title: `${about(ended).name} is installed` });
  }, [downloading, models, toast]);

  const run = (action: Promise<Models>) =>
    void action.then(setModels, (e) =>
      toast({ tone: "error", title: errorText(e) }),
    );

  const used =
    models &&
    all(models).reduce(
      (sum, m) => sum + (m.installed ? m.bytes : m.partialBytes),
      0,
    );
  const doomed = models && all(models).find((m) => m.item === deleting);

  return (
    <>
      <header className="flex flex-col gap-1">
        <h1 className="text-[20px] font-semibold">Models</h1>
        <p className="text-[13px] text-muted">
          A model turns speech into text on this PC. Downloads come from
          huggingface.co and are checked before use. After that, no internet is
          needed.
        </p>
      </header>

      {hardware && <ThisPc hardware={hardware} />}

      {models ? (
        <>
          <ul className="flex flex-col gap-3">
            {models.models.map((model) => (
              <ModelCard
                key={model.tier}
                item={model.tier}
                files={model}
                facts={facts(
                  model,
                  // Built-in graphics are closer to the processor.
                  hardware?.recommended === "accurate",
                )}
                state={models}
                recommended={hardware?.recommended === model.tier}
                onDownload={() => run(downloadModel(model.tier))}
                onCancel={() => run(cancelDownload())}
                onDelete={() => setDeleting(model.tier)}
              />
            ))}
            <ModelCard
              item="speakers"
              files={models.speakers}
              facts={["1 hour of audio in about 2 min on the processor"]}
              state={models}
              onDownload={() => run(downloadModel("speakers"))}
              onCancel={() => run(cancelDownload())}
              onDelete={() => setDeleting("speakers")}
            />
          </ul>
          <p className="tabular text-[12.5px] text-muted">
            Models use {size(used ?? 0)} on this PC.
            {models.freeBytes !== null && ` ${size(models.freeBytes)} free.`}
          </p>
          <p className="text-[12px] text-subtle">
            {hardware?.recommended === "accurate"
              ? "Times are for a graphics card. "
              : "Times are for a processor. "}
            Speed and mistakes were measured with clear English speech on one PC
            (Ryzen 5 5600G, Radeon RX 7600). Yours will differ. Expect more
            mistakes with noise, accents and other languages.
          </p>
        </>
      ) : loadError ? (
        <EmptyState
          icon={<CircleAlert />}
          tone="error"
          title="The models could not be listed"
        >
          {loadError}
        </EmptyState>
      ) : (
        <div className="grid flex-1 place-items-center">
          <Spinner label="Loading models" />
        </div>
      )}

      <ConfirmDialog
        open={doomed !== undefined}
        onOpenChange={(open) => !open && setDeleting(undefined)}
        title={doomed ? `Delete ${about(doomed.item).name}?` : ""}
        description={
          doomed &&
          `This frees ${size(doomed.installed ? doomed.bytes : doomed.partialBytes)}. ${doomed.item === "speakers" ? "Labels you already have stay. " : ""}You can download it again at any time.`
        }
        confirmLabel="Delete"
        onConfirm={() => doomed && run(deleteModel(doomed.item))}
      />
    </>
  );
}

function ThisPc({ hardware }: { hardware: Hardware }) {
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

/** `graphics`: this PC has a separate graphics card. */
const facts = (model: Model, graphics: boolean) => [
  `about ${model.wordErrors} mistakes in 100 words`,
  `1 hour of audio in ${minutes(graphics ? model.gpuSpeed : model.cpuSpeed)}`,
  `${size(model.memoryBytes)} memory`,
];

function ModelCard({
  item,
  files,
  facts,
  state,
  recommended,
  onDownload,
  onCancel,
  onDelete,
}: {
  item: Item;
  files: { bytes: number; installed: boolean; partialBytes: number };
  facts: string[];
  state: Models;
  recommended?: boolean;
  onDownload: () => void;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const { name, use } = about(item);
  const { installed, partialBytes, bytes } = files;
  const download = state.download?.item === item ? state.download : undefined;
  const failure =
    state.failure?.item === item ? state.failure.message : undefined;
  const titleId = `model-${item}`;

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
            {installed && <Badge>Installed</Badge>}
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

/** Time to transcribe one hour of audio. */
const minutes = (speed: number) => {
  const value = 60 / speed;
  return value < 1 ? "under 1 min" : `${Math.round(value)} min`;
};
