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
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  cancelDownload,
  deleteModel,
  downloadModel,
  errorText,
  getHardware,
  getModels,
  type Hardware,
  type Model,
  type Models,
  type Tier,
} from "../api";
import { TIERS } from "../labels";

const POLL_MS = 400;

/** Decimal units, as used by download sites and the model publisher. */
const size = (bytes: number) =>
  bytes >= 1e9
    ? `${(bytes / 1e9).toFixed(1)} GB`
    : `${Math.round(bytes / 1e6)} MB`;
/** Memory is sold in binary units. */
const memory = (bytes: number) => `${Math.round(bytes / 2 ** 30)} GB`;

export function ModelsPage() {
  const toast = useToast();
  const [models, setModels] = useState<Models>();
  const [loadError, setLoadError] = useState<string>();
  const [hardware, setHardware] = useState<Hardware>();
  const [deleting, setDeleting] = useState<Tier>();
  const downloading = models?.download?.tier;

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
    if (models?.models.some((m) => m.tier === ended && m.installed))
      toast({ tone: "success", title: `${TIERS[ended].name} is installed` });
  }, [downloading, models, toast]);

  const run = (action: Promise<Models>) =>
    void action.then(setModels, (e) =>
      toast({ tone: "error", title: errorText(e) }),
    );

  const used = models?.models.reduce(
    (sum, m) => sum + (m.installed ? m.bytes : 0) + m.partialBytes,
    0,
  );
  const doomed = models?.models.find((m) => m.tier === deleting);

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
                model={model}
                state={models}
                recommended={hardware?.recommended === model.tier}
                onDownload={() => run(downloadModel(model.tier))}
                onCancel={() => run(cancelDownload())}
                onDelete={() => setDeleting(model.tier)}
              />
            ))}
          </ul>
          <p className="tabular text-[12.5px] text-muted">
            Models use {size(used ?? 0)} on this PC.
            {models.freeBytes !== null && ` ${size(models.freeBytes)} free.`}
          </p>
          <p className="text-[12px] text-subtle">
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
        title={doomed ? `Delete ${TIERS[doomed.tier].name}?` : ""}
        description={
          doomed &&
          `This frees ${size(doomed.installed ? doomed.bytes : doomed.partialBytes)}. You can download the model again at any time.`
        }
        confirmLabel="Delete"
        onConfirm={() => doomed && run(deleteModel(doomed.tier))}
      />
    </>
  );
}

function ThisPc({ hardware }: { hardware: Hardware }) {
  const { cpu, threads, memoryBytes, gpus, vulkan } = hardware;
  return (
    <section
      aria-labelledby="this-pc"
      className="rounded-lg border border-line bg-panel px-4 py-3"
    >
      <h2 id="this-pc" className="text-[13px] font-semibold">
        This PC
      </h2>
      <dl className="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[12.5px]">
        <Fact name="Processor">
          {cpu || "Unknown"} ({threads} threads)
        </Fact>
        <Fact name="Memory">
          {memoryBytes ? memory(memoryBytes) : "Unknown"}
        </Fact>
        <Fact name="Graphics">
          {gpus.length
            ? gpus
                .map((g) =>
                  // Built-in graphics share the PC's memory.
                  g.dedicatedBytes >= 2 ** 30
                    ? `${g.name} (${memory(g.dedicatedBytes)})`
                    : g.name,
                )
                .join(", ")
            : "None found"}
          {gpus.length > 0 &&
            !vulkan &&
            ". Its driver has no Vulkan support, so the processor will be used."}
        </Fact>
      </dl>
    </section>
  );
}

function ModelCard({
  model,
  state,
  recommended,
  onDownload,
  onCancel,
  onDelete,
}: {
  model: Model;
  state: Models;
  recommended: boolean;
  onDownload: () => void;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const { name, use } = TIERS[model.tier];
  const { installed, partialBytes, bytes } = model;
  const download =
    state.download?.tier === model.tier ? state.download : undefined;
  const failure =
    state.failure?.tier === model.tier ? state.failure.message : undefined;
  const titleId = `model-${model.tier}`;

  return (
    <li
      aria-labelledby={titleId}
      className="rounded-lg border border-line bg-surface p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id={titleId} className="text-[14px] font-semibold">
              {name}
            </h2>
            {recommended && <Badge tone="accent">Recommended</Badge>}
            {installed && <Badge>Installed</Badge>}
          </div>
          <p className="mt-0.5 text-[12.5px] text-muted">{use}</p>
        </div>
        <div className="flex gap-2">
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

      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 border-t border-line pt-3 text-[12.5px] sm:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)]">
        <Fact name="Download">{size(bytes)}</Fact>
        <Fact name="Memory needed">{size(model.memoryBytes)}</Fact>
        <Fact name="Mistakes">about {model.wordErrors} in 100 words</Fact>
        <Fact name="1 hour of audio">
          {minutes(model.cpuSpeed)} on processor, {minutes(model.gpuSpeed)} on
          graphics card
        </Fact>
      </dl>
    </li>
  );
}

/** Time to transcribe one hour of audio. */
const minutes = (speed: number) => {
  const value = 60 / speed;
  return value < 1 ? "under 1 min" : `${Math.round(value)} min`;
};

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-subtle">{name}</dt>
      <dd className="tabular min-w-0 break-words">{children}</dd>
    </>
  );
}
