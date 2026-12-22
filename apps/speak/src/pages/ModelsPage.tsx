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
  type Model,
  type ModelId,
  type Models,
} from "../api";
import { MODELS } from "../labels";

const POLL_MS = 400;

export function ModelsPage() {
  const toast = useToast();
  const [state, setState] = useState<Models>();
  const [loadError, setLoadError] = useState<string>();
  const [hardware, setHardware] = useState<Hardware>();
  const [deleting, setDeleting] = useState<ModelId>();
  const downloading = state?.download?.item;

  const refresh = useCallback(
    () => getModels().then(setState, (e) => setLoadError(errorText(e))),
    [],
  );
  useEffect(() => {
    void refresh();
    // Without this the page only lacks the notes about this PC.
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
    if (state?.models.some((m) => m.id === ended && m.installed))
      toast({ tone: "success", title: `${MODELS[ended].name} is installed` });
  }, [downloading, state, toast]);

  const run = (action: Promise<Models>) =>
    void action.then(setState, (e) =>
      toast({ tone: "error", title: errorText(e) }),
    );

  const used = state?.models.reduce(
    (sum, m) => sum + (m.installed ? m.bytes : m.partialBytes),
    0,
  );
  const doomed = state?.models.find((m) => m.id === deleting);

  return (
    <>
      <header className="flex flex-col gap-1">
        <h1 className="text-[20px] font-semibold">Models</h1>
        <p className="text-[13px] text-muted">
          Each model can do different things. Downloads come from huggingface.co
          and are checked before use. After that, no internet is needed.
        </p>
      </header>

      {hardware && <ThisPc hardware={hardware} />}

      {state ? (
        <>
          <ul className="flex flex-col gap-3">
            {state.models.map((model) => {
              const { name, use, source } = MODELS[model.id];
              return (
                <ModelCard
                  key={model.id}
                  id={model.id}
                  name={name}
                  use={use}
                  files={model}
                  facts={[source, speed(model, hardware)]}
                  note={
                    hardware && !hardware.suitable.includes(model.id)
                      ? `Slow on this PC. Needs a graphics card with about ${Math.ceil(model.gpuBytes / 1e9)} GB of memory.`
                      : undefined
                  }
                  recommended={model.id === "small"}
                  download={
                    state.download?.item === model.id
                      ? state.download
                      : undefined
                  }
                  failure={
                    state.failure?.item === model.id
                      ? state.failure.message
                      : undefined
                  }
                  onDownload={() => run(downloadModel(model.id))}
                  onCancel={() => run(cancelDownload())}
                  onDelete={() => setDeleting(model.id)}
                />
              );
            })}
          </ul>
          <p className="tabular text-[12.5px] text-muted">
            Models use {size(used ?? 0)} on this PC.
            {state.freeBytes !== null && ` ${size(state.freeBytes)} free.`}
          </p>
          <p className="text-[12px] text-subtle">
            Speed was measured with English texts on one PC (Ryzen 5 5600G,
            Radeon RX 7600). Yours will differ.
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
        title={doomed ? `Delete ${MODELS[doomed.id].name}?` : ""}
        description={
          doomed &&
          `This frees ${size(doomed.installed ? doomed.bytes : doomed.partialBytes)}. You can download it again at any time.`
        }
        confirmLabel="Delete"
        onConfirm={() => doomed && run(deleteModel(doomed.id))}
      />
    </>
  );
}

/** How long one minute of speech takes, on the part that suits this PC. */
function speed({ gpuSpeed, cpuSpeed }: Model, hardware?: Hardware) {
  // Without a suitable graphics card only the small model is left.
  const processor = hardware && hardware.suitable.length < 2 && cpuSpeed;
  return processor
    ? `1 minute of speech in about ${Math.round(60 / processor)} s on the processor`
    : `1 minute of speech in about ${Math.round(60 / gpuSpeed)} s on a graphics card`;
}
