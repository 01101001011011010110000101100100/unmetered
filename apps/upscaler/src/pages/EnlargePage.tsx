import { Button, cn, Spinner, useToast } from "@unmetered/ui";
import type { PcHardware } from "@unmetered/ui/model-card";
import { FolderPlus, ImagePlus } from "lucide-react";
import { useState } from "react";
import {
  addFolder,
  addImages,
  errorText,
  type Added,
  type Model,
  type Queue,
  type Studio,
} from "../api";
import { addedText, spoken } from "../labels";
import { ManyImages } from "./ManyImages";
import { OneImage, type Choice } from "./OneImage";

/** Shows one image to compare it, or a list as soon as there are several. */
export function EnlargePage({
  studio,
  queue,
  choice,
  models,
  hardware,
  gpu,
  over,
  onStudio,
  onQueue,
  onChoice,
  onRefresh,
  onModels,
}: {
  studio: Studio;
  queue: Queue;
  choice: Choice;
  models: Model[];
  hardware?: PcHardware;
  /** The setting. The PC may still not have a graphics card. */
  gpu: boolean;
  /** Files are being dragged over the window. */
  over: boolean;
  onStudio: (studio: Studio) => void;
  onQueue: (queue: Queue) => void;
  onChoice: (choice: Choice) => void;
  onRefresh: () => Promise<void>;
  onModels: () => void;
}) {
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const loading = asking || studio.opening;
  const list = queue.running || queue.waiting + queue.done + queue.failed > 0;
  const start = !list && !studio.image;

  const add = (ask: () => Promise<Added | null>) => {
    setAsking(true);
    void ask()
      .then(
        (added) => added && toast({ title: addedText(added) }),
        (e) => toast({ tone: "error", title: errorText(e) }),
      )
      .then(onRefresh)
      .finally(() => setAsking(false));
  };
  const verb = list ? "Add" : "Choose";
  const disabled = loading || studio.work !== null;
  const buttons = (
    <>
      <Button
        data-next={start ? "" : undefined}
        variant={start ? "primary" : "secondary"}
        disabled={disabled}
        onClick={() => add(addImages)}
      >
        <ImagePlus aria-hidden="true" />
        {verb} images
      </Button>
      <Button disabled={disabled} onClick={() => add(addFolder)}>
        <FolderPlus aria-hidden="true" />
        {verb} folder
      </Button>
    </>
  );

  return (
    <>
      {/* Always there, because screen readers miss a new element. */}
      <p role="status" className="sr-only">
        {spoken(studio, queue)}
      </p>
      {list ? (
        <ManyImages
          queue={queue}
          models={models}
          over={over}
          buttons={buttons}
          onQueue={onQueue}
          onModels={onModels}
        />
      ) : studio.image ? (
        <OneImage
          studio={studio}
          image={studio.image}
          choice={choice}
          models={models}
          hardware={hardware}
          gpu={gpu}
          over={over}
          loading={loading}
          buttons={buttons}
          onStudio={onStudio}
          onChoice={onChoice}
          onModels={onModels}
        />
      ) : (
        <>
          <header className="flex flex-col gap-1">
            <h1 className="text-[20px] font-semibold">Enlarge</h1>
            <p className="text-[13px] text-muted">
              Makes images larger and sharper. Everything happens on this PC.
            </p>
          </header>
          <section
            aria-label="Choose images"
            className={cn(
              "flex min-h-[320px] flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-line-strong bg-surface px-6 py-10 text-center transition-colors",
              over && "border-[var(--ring)] bg-accent-soft",
            )}
          >
            <Growing />
            <h2 className="mt-7 text-[17px] font-semibold">
              {over ? "Drop here" : "Drop an image, many, or a folder"}
            </h2>
            <p className="mt-1 text-[13px] text-muted">
              PNG, JPEG, WebP or BMP, up to 64 million pixels
            </p>
            <div className="mt-5 flex min-h-8 flex-wrap items-center justify-center gap-2">
              {loading ? (
                <Spinner label="Opening" className="size-5" />
              ) : (
                buttons
              )}
            </div>
          </section>
        </>
      )}
      <Honest />
    </>
  );
}

/** The same hill, coarse and small, then clear and large. */
const Growing = () => (
  <svg viewBox="0 0 190 104" className="w-[190px]" aria-hidden="true">
    <defs>
      <clipPath id="large">
        <rect x="90" y="4" width="96" height="96" rx="14" />
      </clipPath>
    </defs>
    <g shapeRendering="crispEdges">
      <path d="M4 60h40v40H4z" fill="var(--elevated)" />
      <path d="M28 66h8v8h-8z" fill="var(--accent)" />
      <path d="M4 92h40v8H4zM4 84h32v8H4zM12 76h16v8H12z" fill="var(--muted)" />
    </g>
    <path
      d="M56 80h18m-6-6 6 6-6 6"
      fill="none"
      stroke="var(--muted)"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <g clipPath="url(#large)">
      <path d="M90 4h96v96H90z" fill="var(--elevated)" />
      <circle cx="157" cy="30" r="10" fill="var(--accent)" />
      <path
        d="M86 104V74c10-14 18-24 28-24s18 12 28 26c5-6 9-9 15-9 11 0 20 10 33 25v12z"
        fill="var(--muted)"
      />
    </g>
  </svg>
);

const Honest = () => (
  <p className="text-[12px] text-subtle">
    The app guesses fine detail. Do not use it to recognise a face or to read a
    number plate.
  </p>
);
