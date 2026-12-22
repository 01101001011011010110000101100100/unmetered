/** Telling speakers apart: starting it, names and corrections. */
import {
  Button,
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  Input,
  Label,
  Progress,
  Select,
} from "@unmetered/ui";
import { size } from "@unmetered/ui/model-card";
import { PencilLine, UserRoundPlus } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  cancelDownload,
  downloadModel,
  errorText,
  getModels,
  type Models,
} from "./api";

const POLL_MS = 400;
const MOST_PEOPLE = 10;

/** Asks how many people speak and, the first time, downloads the models. */
export function LabelDialog({
  open,
  again,
  onOpenChange,
  onStart,
}: {
  open: boolean;
  /** There are labels already. */
  again: boolean;
  onOpenChange: (open: boolean) => void;
  onStart: (people: number | null) => void;
}) {
  const [models, setModels] = useState<Models>();
  const [error, setError] = useState<string>();
  const [people, setPeople] = useState("");
  /** Labelling starts by itself after the download. */
  const [waiting, setWaiting] = useState(false);
  const speakers = models?.speakers;
  const download =
    models?.download?.item === "speakers" ? models.download : undefined;
  const installed = speakers?.installed ?? false;

  const take = useCallback(
    (answer: Promise<Models>) =>
      answer.then(
        (next) => {
          setModels(next);
          setError(undefined);
        },
        (e) => {
          setError(errorText(e));
          setWaiting(false);
        },
      ),
    [],
  );
  useEffect(() => {
    if (!open) return;
    setWaiting(false);
    void take(getModels());
  }, [open, take]);
  const downloading = download !== undefined;
  useEffect(() => {
    if (!open || !downloading) return;
    const timer = setInterval(() => void take(getModels()), POLL_MS);
    return () => clearInterval(timer);
  }, [open, downloading, take]);

  const start = () => {
    onOpenChange(false);
    onStart(people ? Number(people) : null);
  };
  const latest = useRef(start);
  latest.current = start;
  useEffect(() => {
    if (!open || !waiting || downloading || !models) return;
    setWaiting(false);
    // Otherwise it was cancelled or failed.
    if (installed) latest.current();
  }, [open, waiting, downloading, installed, models]);

  const failure =
    error ??
    (models?.failure?.item === "speakers" && !download
      ? models.failure.message
      : undefined);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Label speakers"
        description="Finds out who says what, on this PC. Voices are only compared within this file."
      >
        <DialogBody className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="people">How many people speak?</Label>
            <Select
              id="people"
              className="w-auto"
              value={people}
              onChange={(e) => setPeople(e.target.value)}
            >
              <option value="">Find out</option>
              {Array.from({ length: MOST_PEOPLE - 1 }, (_, i) => (
                <option key={i} value={i + 2}>
                  {i + 2}
                </option>
              ))}
            </Select>
          </div>
          <p className="text-[12.5px] text-muted">
            If you know the number, choose it to avoid a wrong count. Expect
            some mistakes, mostly where people talk at the same time. You can
            correct them afterwards.
            {again && " New labels replace the current ones and their names."}
          </p>
          {speakers && !installed && !download && (
            <p className="text-[12.5px]">
              This needs two small models from huggingface.co,{" "}
              {size(speakers.bytes)} in total. They are downloaded once.
            </p>
          )}
          {download && speakers && (
            <div>
              <Progress
                label="Downloading the speaker models"
                value={download.receivedBytes / speakers.bytes}
              />
              <p className="tabular mt-1.5 text-[12px] text-muted">
                {size(download.receivedBytes)} of {size(speakers.bytes)}
              </p>
            </div>
          )}
          {failure && (
            <p role="alert" className="text-[12.5px] text-danger">
              {failure}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          {download ? (
            <Button
              size="sm"
              disabled={download.cancelling}
              onClick={() => void take(cancelDownload())}
            >
              Cancel download
            </Button>
          ) : (
            <>
              <DialogClose asChild>
                <Button size="sm">Cancel</Button>
              </DialogClose>
              <Button
                size="sm"
                variant="primary"
                disabled={!speakers}
                onClick={() => {
                  if (installed) return start();
                  void take(downloadModel("speakers")).then(() =>
                    setWaiting(true),
                  );
                }}
              >
                {installed || !speakers
                  ? "Label speakers"
                  : `Download ${size(speakers.bytes)} and start`}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function RenameDialog({
  name,
  onClose,
  onRename,
}: {
  /** The current name. Closed while `undefined`. */
  name: string | undefined;
  onClose: () => void;
  /** Resolves to false when the name could not be saved. */
  onRename: (name: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState("");
  useEffect(() => setDraft(name ?? ""), [name]);
  return (
    <Dialog
      open={name !== undefined}
      onOpenChange={(open) => !open && onClose()}
    >
      <DialogContent
        title={`Rename ${name ?? ""}`}
        description="Changes the name everywhere in this transcript. If you give two people the same name, they become one person."
        className="w-[min(380px,calc(100vw-32px))]"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void onRename(draft).then((saved) => saved && onClose());
          }}
        >
          <DialogBody>
            <Input
              aria-label="Name"
              className="w-full"
              maxLength={60}
              value={draft}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setDraft(e.target.value)}
            />
          </DialogBody>
          <DialogFooter>
            <DialogClose asChild>
              <Button size="sm">Cancel</Button>
            </DialogClose>
            <Button
              size="sm"
              type="submit"
              variant="primary"
              disabled={!draft.trim()}
            >
              Rename
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Corrects who said something. */
export function SpeakerMenu({
  names,
  speaker,
  title,
  onChoose,
  onRename,
}: {
  names: string[];
  speaker: number;
  title: string;
  /** `null` is someone who is not in the list yet. */
  onChoose: (speaker: number | null) => void;
  onRename?: () => void;
}) {
  return (
    <DropdownMenuContent>
      <DropdownMenuLabel>{title}</DropdownMenuLabel>
      {names.map((name, i) => (
        <DropdownMenuCheckboxItem
          key={i}
          checked={i === speaker}
          onSelect={() => i !== speaker && onChoose(i)}
        >
          <span className="max-w-60 truncate">{name}</span>
        </DropdownMenuCheckboxItem>
      ))}
      <DropdownMenuItem onSelect={() => onChoose(null)}>
        <UserRoundPlus aria-hidden="true" />
        Someone else
      </DropdownMenuItem>
      {onRename && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onRename}>
            <PencilLine aria-hidden="true" />
            Rename
          </DropdownMenuItem>
        </>
      )}
    </DropdownMenuContent>
  );
}
