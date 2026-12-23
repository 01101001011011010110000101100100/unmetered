import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Progress,
  Segmented,
  useToast,
} from "@unmetered/ui";
import type { PcHardware } from "@unmetered/ui/model-card";
import { ChevronDown, CircleCheck, Download, Sparkles } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import {
  enlarge,
  errorText,
  save,
  stop,
  type Format,
  type Image,
  type Model,
  type ModelId,
  type Scale,
  type Studio,
  type Work,
} from "../api";
import { Compare } from "../Compare";
import { Labelled } from "../Labelled";
import { duration, guess, MODELS, pixels, usesGpu } from "../labels";

export interface Choice {
  model: ModelId;
  scale: Scale;
}

/** One open image: compare it, enlarge it, save it. */
export function OneImage({
  studio,
  image,
  choice,
  models,
  hardware,
  gpu,
  over,
  loading,
  buttons,
  onStudio,
  onChoice,
  onModels,
}: {
  studio: Studio;
  image: Image;
  choice: Choice;
  models: Model[];
  hardware?: PcHardware;
  /** The setting. The PC may still not have a graphics card. */
  gpu: boolean;
  /** A file is being dragged over the window. */
  over: boolean;
  /** Other files are being opened. */
  loading: boolean;
  /** For choosing other files. */
  buttons: ReactNode;
  onStudio: (studio: Studio) => void;
  onChoice: (choice: Choice) => void;
  onModels: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const { work, result, failure } = studio;
  const fail = (e: unknown) => toast({ tone: "error", title: errorText(e) });

  const saveAs = (format: Format) => {
    setBusy(true);
    void save(format)
      .then((saved) => {
        if (!saved) return;
        toast({ tone: "success", title: "Image saved" });
        if (result) onStudio({ ...studio, result: { ...result, saved } });
      }, fail)
      .finally(() => setBusy(false));
  };

  const model = models.find((m) => m.id === choice.model);
  const onGpu = usesGpu(gpu, hardware);
  const seconds = model && guess(model, image, onGpu);
  /** The result is what the choices below say. */
  const current =
    result?.model === choice.model && result.scale === choice.scale;

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h1 className="truncate text-[17px] font-semibold" title={image.name}>
            {image.name}
          </h1>
          <p className="tabular text-[12.5px] text-muted">{pixels(image)}</p>
        </div>
        <div className="flex flex-wrap gap-2">{buttons}</div>
      </header>

      <Compare
        image={image}
        result={result}
        className={cn(
          "min-h-[280px] flex-1",
          over && "outline-2 outline-offset-4 outline-[var(--ring)]",
        )}
      />

      {/* One place for choices, progress and saving, so the image stays put. */}
      <div className="flex min-h-[116px] flex-col justify-center rounded-xl border border-line bg-surface px-4 py-3.5">
        {work ? (
          <Working work={work} image={image} />
        ) : (
          <section aria-label="Options" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
              <Labelled text="Model">
                <Segmented
                  label="Model"
                  value={choice.model}
                  onValueChange={(model) => onChoice({ ...choice, model })}
                  options={models.map(({ id }) => ({
                    value: id,
                    label: MODELS[id].name,
                  }))}
                />
              </Labelled>
              <Labelled text="Size">
                <Segmented
                  label="Size"
                  value={String(choice.scale)}
                  onValueChange={(scale) =>
                    onChoice({ ...choice, scale: scale === "2" ? 2 : 4 })
                  }
                  options={[
                    { value: "2", label: "2x" },
                    { value: "4", label: "4x" },
                  ]}
                />
              </Labelled>
              <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                {model && !model.installed ? (
                  <Button data-next="" variant="primary" onClick={onModels}>
                    <Download aria-hidden="true" />
                    Get this model
                  </Button>
                ) : (
                  <Button
                    data-next={current ? undefined : ""}
                    variant={current ? "secondary" : "primary"}
                    disabled={!model || loading}
                    onClick={() =>
                      void enlarge(choice.model, choice.scale).then(
                        onStudio,
                        fail,
                      )
                    }
                  >
                    <Sparkles aria-hidden="true" />
                    {current ? "Enlarge again" : "Enlarge"}
                  </Button>
                )}
                {result && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        data-next={current ? "" : undefined}
                        variant={current ? "primary" : "secondary"}
                        disabled={busy}
                      >
                        <Download aria-hidden="true" />
                        {busy ? "Saving" : "Save image"}
                        <ChevronDown aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => saveAs("png")}>
                        PNG: best quality, large file
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => saveAs("jpeg")}>
                        {image.transparent
                          ? "JPEG: smaller file, white background"
                          : "JPEG: smaller file"}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            </div>
            {failure ? (
              <p role="alert" className="text-[12.5px] text-danger">
                {failure}
              </p>
            ) : result && current ? (
              <p className="tabular flex items-center gap-1.5 text-[12.5px] text-muted">
                <CircleCheck
                  className="size-4 shrink-0 text-accent-fg"
                  aria-hidden="true"
                />
                <span>
                  <span className="font-medium text-fg">
                    {pixels(image)} → {pixels(result)}
                  </span>{" "}
                  in {duration(result.seconds)}
                  {result.saved && " · saved"}
                </span>
              </p>
            ) : (
              <p className="tabular text-[12.5px] text-muted">
                {MODELS[choice.model].use} Becomes{" "}
                {pixels({
                  width: image.width * choice.scale,
                  height: image.height * choice.scale,
                })}
                {seconds !== undefined && (
                  <span className={cn(seconds > 600 && "text-warning")}>
                    , in roughly {duration(seconds)} on{" "}
                    {onGpu ? "a graphics card" : "the processor"}
                  </span>
                )}
                .
              </p>
            )}
          </section>
        )}
      </div>
    </>
  );
}

function Working({ work, image }: { work: Work; image: Image }) {
  const [stopping, setStopping] = useState(false);
  useEffect(() => setStopping(false), [image.id]);
  const { progress, secondsLeft, gpu, gpuFailed } = work;
  return (
    <section
      aria-label="Progress"
      // Not the button, or pressing Enter for too long would stop it.
      data-next=""
      tabIndex={-1}
      className="flex items-center gap-4 outline-none"
    >
      <div className="min-w-0 flex-1">
        <p className="mb-2.5 flex items-baseline justify-between text-[13px] font-medium">
          Enlarging with {MODELS[work.model].name}, {work.scale}x
          {progress !== null && (
            <span className="tabular">{Math.floor(progress * 100)}%</span>
          )}
        </p>
        <Progress label="Enlarging" value={progress ?? undefined} />
        <p className="tabular mt-2 text-[12.5px] text-muted">
          {stopping
            ? "Stopping"
            : progress === null
              ? "Loading the model"
              : progress >= 1
                ? "Finishing the image"
                : secondsLeft === null
                  ? "Enlarging"
                  : `About ${duration(secondsLeft)} left`}
          {progress !== null && ` · ${gpu ?? "Processor"}`}
        </p>
        {gpuFailed && (
          <p className="mt-1 text-[12px] text-warning">
            The graphics card did not manage this image, so the processor does
            it. That takes longer.
          </p>
        )}
      </div>
      <Button
        disabled={stopping}
        onClick={() => {
          setStopping(true);
          void stop();
        }}
      >
        Stop
      </Button>
    </section>
  );
}
