import { ConfirmDialog, EmptyState, Spinner, useToast } from "@unmetered/ui";
import { ModelCard, size, ThisPc } from "@unmetered/ui/model-card";
import { CircleAlert } from "lucide-react";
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
import { TIERS } from "../labels";

const POLL_MS = 400;
const SPEAKERS = {
  name: "Speaker labels",
  use: "Tells the people in a recording apart. Optional, for conversations.",
};
const about = (item: Item) => (item === "speakers" ? SPEAKERS : TIERS[item]);
/** What the card of an item shows about it. */
const cardOf = (item: Item, { download, failure }: Models) => ({
  id: item,
  ...about(item),
  download: download?.item === item ? download : undefined,
  failure: failure?.item === item ? failure.message : undefined,
});
const all = ({ models, speakers }: Models) => [
  ...models.map((m) => ({ ...m, item: m.tier as Item })),
  { ...speakers, item: "speakers" as Item },
];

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
                {...cardOf(model.tier, models)}
                files={model}
                facts={facts(
                  model,
                  // Built-in graphics are closer to the processor.
                  hardware?.recommended === "accurate",
                )}
                recommended={hardware?.recommended === model.tier}
                onDownload={() => run(downloadModel(model.tier))}
                onCancel={() => run(cancelDownload())}
                onDelete={() => setDeleting(model.tier)}
              />
            ))}
            <ModelCard
              {...cardOf("speakers", models)}
              files={models.speakers}
              facts={["1 hour of audio in about 2 min on the processor"]}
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

/** `graphics`: this PC has a separate graphics card. */
const facts = (model: Model, graphics: boolean) => [
  `about ${model.wordErrors} mistakes in 100 words`,
  `1 hour of audio in ${minutes(graphics ? model.gpuSpeed : model.cpuSpeed)}`,
  `${size(model.memoryBytes)} memory`,
];

/** Time to transcribe one hour of audio. */
const minutes = (speed: number) => {
  const value = 60 / speed;
  return value < 1 ? "under 1 min" : `${Math.round(value)} min`;
};
