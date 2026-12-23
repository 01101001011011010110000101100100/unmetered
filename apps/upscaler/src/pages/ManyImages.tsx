import {
  Button,
  cn,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Progress,
  Segmented,
  Spinner,
  Tip,
  useToast,
} from "@unmetered/ui";
import {
  CircleAlert,
  CircleCheck,
  Clock,
  Download,
  Ellipsis,
  Folder,
  FolderOpen,
  Pause,
  Play,
  RotateCw,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useState, type ReactNode } from "react";
import {
  chooseOutput,
  clearQueue,
  errorText,
  getQueueRows,
  openOutput,
  openResult,
  pauseQueue,
  removeFromQueue,
  resetOutput,
  retryQueue,
  setQueue,
  startQueue,
  type Model,
  type Queue,
  type QueueRow,
} from "../api";
import { Labelled } from "../Labelled";
import { duration, MODELS } from "../labels";

/** The list of images, and working through it. */
export function ManyImages({
  queue,
  models,
  over,
  buttons,
  onQueue,
  onModels,
}: {
  queue: Queue;
  models: Model[];
  /** Files are being dragged over the window. */
  over: boolean;
  /** For adding more. */
  buttons: ReactNode;
  onQueue: (queue: Queue) => void;
  onModels: () => void;
}) {
  const toast = useToast();
  const [rows, setRows] = useState<QueueRow[]>();
  const [filter, setFilter] = useState<"all" | "failed">("all");
  const [clearing, setClearing] = useState(false);
  const { running, waiting, done, failed, current, revision } = queue;
  const total = waiting + done + failed + (current ? 1 : 0);

  useEffect(() => {
    let wanted = true;
    getQueueRows().then(
      (rows) => wanted && setRows(rows),
      () => undefined,
    );
    return () => {
      wanted = false;
    };
  }, [revision]);
  useEffect(() => {
    if (failed === 0) setFilter("all");
  }, [failed]);

  const fail = useCallback(
    (e: unknown) => toast({ tone: "error", title: errorText(e) }),
    [toast],
  );
  const run = (task: Promise<Queue>) => void task.then(onQueue, fail);
  const remove = useCallback(
    (id: number) => void removeFromQueue(id).then(onQueue, fail),
    [fail, onQueue],
  );
  const open = useCallback(
    (id: number) => void openResult(id).catch(fail),
    [fail],
  );

  const model = models.find((m) => m.id === queue.model);
  const plan = (change: Partial<Pick<Queue, "model" | "scale" | "format">>) => {
    const { model, scale, format } = queue;
    run(setQueue({ model, scale, format, ...change }));
  };
  const shown = rows?.filter((r) => filter === "all" || r.status === "failed");

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h1 className="tabular text-[17px] font-semibold">
            {total} {total === 1 ? "image" : "images"}
          </h1>
          <p className="text-[12.5px] text-muted">
            Your originals are never changed.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">{buttons}</div>
      </header>

      <section
        aria-label="Work"
        className={cn(
          "flex min-h-[116px] flex-col justify-center rounded-xl border border-line bg-surface px-4 py-3.5",
          over && "outline-2 outline-offset-4 outline-[var(--ring)]",
        )}
      >
        {running ? (
          <Working queue={queue} total={total} />
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
              <Labelled text="Model">
                <Segmented
                  label="Model"
                  value={queue.model}
                  onValueChange={(model) => plan({ model })}
                  options={models.map(({ id }) => ({
                    value: id,
                    label: MODELS[id].name,
                  }))}
                />
              </Labelled>
              <Labelled text="Size">
                <Segmented
                  label="Size"
                  value={String(queue.scale)}
                  onValueChange={(scale) =>
                    plan({ scale: scale === "2" ? 2 : 4 })
                  }
                  options={[
                    { value: "2", label: "2x" },
                    { value: "4", label: "4x" },
                  ]}
                />
              </Labelled>
              <Labelled text="Save as">
                <Segmented
                  label="Save as"
                  value={queue.format}
                  onValueChange={(format) => plan({ format })}
                  options={[
                    {
                      value: "png",
                      label: "PNG",
                      title: "Best quality, large files",
                    },
                    {
                      value: "jpeg",
                      label: "JPEG",
                      title: "Smaller files, white behind what is transparent",
                    },
                  ]}
                />
              </Labelled>
              <div className="ml-auto flex flex-wrap justify-end gap-2">
                {waiting === 0 && (
                  <Button
                    data-next=""
                    title="Empties the list. No file is deleted."
                    onClick={() => run(clearQueue(true))}
                  >
                    Start over
                  </Button>
                )}
                {model && !model.installed && waiting + failed > 0 ? (
                  <Button data-next="" variant="primary" onClick={onModels}>
                    <Download aria-hidden="true" />
                    Get this model
                  </Button>
                ) : waiting > 0 ? (
                  <Button
                    data-next=""
                    variant="primary"
                    onClick={() => run(startQueue())}
                  >
                    <Play aria-hidden="true" />
                    {done + failed > 0 ? "Continue" : "Start"}
                  </Button>
                ) : (
                  failed > 0 && (
                    <Button onClick={() => run(retryQueue())}>
                      <RotateCw aria-hidden="true" />
                      Try failed again
                    </Button>
                  )
                )}
              </div>
            </div>
            <Output queue={queue} onQueue={run} onError={fail} />
            {queue.failure && (
              <p role="alert" className="text-[12.5px] text-danger">
                {queue.failure}
              </p>
            )}
          </div>
        )}
      </section>

      <section aria-label="Images" className="flex min-h-0 flex-col gap-2">
        <div className="flex min-h-8 flex-wrap items-center gap-3">
          <p className="tabular text-[13px] font-medium">
            {waiting === 0 && !running
              ? failed === 0
                ? `All ${total} done`
                : `${done} of ${total} done`
              : `${waiting + (current ? 1 : 0)} of ${total} left`}
          </p>
          {failed > 0 && (
            <Segmented
              size="sm"
              label="Show"
              value={filter}
              onValueChange={setFilter}
              options={[
                { value: "all", label: "All" },
                { value: "failed", label: `Failed (${failed})` },
              ]}
            />
          )}
          <DropdownMenu>
            <Tip label="More">
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="More"
                  className="ml-auto"
                >
                  <Ellipsis aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
            </Tip>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                disabled={failed === 0}
                onSelect={() => run(retryQueue())}
              >
                Try failed again
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={done === 0}
                onSelect={() => run(clearQueue(false))}
              >
                Remove finished from the list
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={running}
                onSelect={() => setClearing(true)}
              >
                Empty the list
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <ul className="overflow-hidden rounded-xl border border-line bg-surface">
          {shown?.map((row) => (
            <RowView key={row.id} row={row} onOpen={open} onRemove={remove} />
          ))}
        </ul>
      </section>

      <ConfirmDialog
        open={clearing}
        onOpenChange={setClearing}
        title="Empty the list?"
        description="No image is deleted: originals and finished results stay where they are."
        confirmLabel="Empty the list"
        onConfirm={() => run(clearQueue(true))}
      />
    </>
  );
}

function Working({ queue, total }: { queue: Queue; total: number }) {
  const [pausing, setPausing] = useState(false);
  const { done, failed, current, secondsLeft } = queue;
  const finished = done + failed;
  return (
    <div
      role="group"
      aria-label="Progress"
      data-next=""
      tabIndex={-1}
      className="flex items-center gap-4 outline-none"
    >
      <div className="min-w-0 flex-1">
        <p className="tabular mb-2.5 flex items-baseline justify-between gap-3 text-[13px] font-medium">
          <span>
            {finished} of {total} finished
          </span>
          {secondsLeft !== null && finished > 0 && (
            <span className="text-muted">
              About {duration(secondsLeft)} left
            </span>
          )}
        </p>
        <Progress
          label="All images"
          value={(finished + (current?.progress ?? 0)) / total}
        />
        <p className="tabular mt-2 flex gap-1.5 text-[12.5px] text-muted">
          {pausing ? (
            "Pausing"
          ) : current ? (
            <>
              <span className="min-w-0 truncate">{current.name}</span>
              <span className="shrink-0">
                ·{" "}
                {current.progress === null
                  ? "Loading the model"
                  : `${Math.floor(current.progress * 100)}% · ${current.gpu ?? "Processor"}`}
              </span>
            </>
          ) : (
            "Starting"
          )}
        </p>
        {current?.gpuFailed && (
          <p className="mt-1 text-[12px] text-warning">
            The graphics card did not manage this image, so the processor does
            it. That takes longer.
          </p>
        )}
      </div>
      <Button
        disabled={pausing}
        title="The current image starts again later"
        onClick={() => {
          setPausing(true);
          void pauseQueue();
        }}
      >
        <Pause aria-hidden="true" />
        Pause
      </Button>
    </div>
  );
}

/** Where results go. */
function Output({
  queue,
  onQueue,
  onError,
}: {
  queue: Queue;
  onQueue: (task: Promise<Queue>) => void;
  onError: (e: unknown) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px]">
      <Folder className="size-4 shrink-0 text-muted" aria-hidden="true" />
      <span className="max-w-full min-w-0 truncate" title={queue.output ?? ""}>
        <span className="text-muted">Results go to </span>
        {queue.output ?? "a folder “Enlarged” next to each image"}
      </span>
      <Button size="sm" variant="ghost" onClick={() => onQueue(chooseOutput())}>
        Change
      </Button>
      {queue.output && (
        <>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void openOutput().catch(onError)}
          >
            Open
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => onQueue(resetOutput())}
          >
            Next to each image
          </Button>
        </>
      )}
    </div>
  );
}

const STATUS = {
  waiting: { text: "Waiting", icon: Clock, color: "text-subtle" },
  running: { text: "In work", icon: Clock, color: "text-fg" },
  done: { text: "Done", icon: CircleCheck, color: "text-accent-fg" },
  failed: { text: "Failed", icon: CircleAlert, color: "text-danger" },
};

/** Lists can be long, so only rows that changed are drawn again. */
const RowView = memo(
  function RowView({
    row,
    onOpen,
    onRemove,
  }: {
    row: QueueRow;
    onOpen: (id: number) => void;
    onRemove: (id: number) => void;
  }) {
    const { text, icon: Icon, color } = STATUS[row.status];
    return (
      <li className="flex min-h-11 items-center gap-3 border-b border-line px-4 py-1.5 [contain-intrinsic-height:44px] [content-visibility:auto] last:border-b-0">
        {row.status === "running" ? (
          <Spinner label={text} className="size-4 shrink-0" />
        ) : (
          <Icon
            className={cn("size-4 shrink-0", color)}
            role="img"
            aria-label={text}
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px]" title={row.name}>
            {row.name}
            {row.folder && (
              <span className="text-[12px] text-subtle"> · {row.folder}</span>
            )}
          </p>
          {row.message && (
            <p className="text-[12px] text-danger">{row.message}</p>
          )}
        </div>
        {row.status === "done" && (
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Open the folder with the result of ${row.name}`}
            title="Open folder"
            onClick={() => onOpen(row.id)}
          >
            <FolderOpen aria-hidden="true" />
          </Button>
        )}
        {row.status !== "running" && (
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Remove ${row.name} from the list`}
            title="Remove from the list"
            onClick={() => onRemove(row.id)}
          >
            <X aria-hidden="true" />
          </Button>
        )}
      </li>
    );
  },
  (a, b) =>
    a.row.id === b.row.id &&
    a.row.status === b.row.status &&
    a.row.message === b.row.message &&
    a.onOpen === b.onOpen &&
    a.onRemove === b.onRemove,
);
