import { FilePlus2, Mic, Play, Square } from "lucide-react";
import { useEffect, useState } from "react";
import {
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  Input,
  Label,
} from "../../../packages/ui/components";
import type { Voice } from "./data";

const textArea =
  "w-full resize-none rounded-md border border-control bg-surface px-2.5 py-2 text-[13px] text-fg placeholder:text-subtle focus-visible:outline-2 focus-visible:outline-[var(--ring)]";

type Props = { onSave: (voice: Voice) => void; onClose: () => void };

export function NewVoice({
  kind,
  ...props
}: Props & { kind?: "clone" | "describe" }) {
  return (
    <Dialog
      open={kind !== undefined}
      onOpenChange={(open) => !open && props.onClose()}
    >
      {kind === "clone" && <Clone {...props} />}
      {kind === "describe" && <Describe {...props} />}
    </Dialog>
  );
}

function Clone({ onSave, onClose }: Props) {
  const [seconds, setSeconds] = useState(0);
  const [recording, setRecording] = useState(false);
  const [allowed, setAllowed] = useState(false);
  const [name, setName] = useState("");
  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [recording]);
  const ready = !recording && seconds >= 3;

  return (
    <DialogContent
      title="Clone a voice"
      description="Use 3 to 20 seconds of one person speaking clearly, without music."
    >
      <DialogBody className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={recording ? "danger" : "primary"}
            onClick={() => {
              if (!recording) setSeconds(0);
              setRecording(!recording);
            }}
          >
            {recording ? <Square /> : <Mic />}
            {recording ? "Stop" : seconds ? "Record again" : "Record"}
          </Button>
          <Button disabled={recording} onClick={() => setSeconds(12)}>
            <FilePlus2 /> Choose a file
          </Button>
          <span className="tabular ml-auto text-[12.5px] text-muted">
            {seconds ? `${seconds} s` : "No sample yet"}
          </span>
        </div>
        {ready && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="said">What is said in the sample</Label>
            <textarea
              id="said"
              rows={2}
              className={textArea}
              placeholder="Type the exact words. This brings the voice closer."
            />
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="clone-name">Name</Label>
          <Input
            id="clone-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="My voice"
          />
        </div>
        <label className="flex items-start gap-2.5 text-[12.5px]">
          <Checkbox
            className="mt-0.5"
            checked={allowed}
            onCheckedChange={(value) => setAllowed(value === true)}
          />
          This is my own voice, or the person gave me permission to clone it.
        </label>
        <p className="text-[12px] text-subtle">
          The sample stays on this PC and is deleted together with the voice.
        </p>
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          disabled={!ready || !allowed}
          onClick={() =>
            onSave({
              id: crypto.randomUUID(),
              name: name.trim() || "My voice",
              about: `Cloned from a ${seconds} second recording`,
              model: "clone",
            })
          }
        >
          Save voice
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

const IDEAS = [
  "Calm woman in her forties, low voice, speaks slowly",
  "Cheerful young man, quick and bright",
  "Old storyteller, warm and gravelly",
];

function Describe({ onSave, onClose }: Props) {
  const [words, setWords] = useState("");
  const [name, setName] = useState("");
  const [takes, setTakes] = useState(0);
  const [chosen, setChosen] = useState(1);

  return (
    <DialogContent
      title="Describe a voice"
      description="Say how the voice should sound: age, pitch, mood, speed, accent."
    >
      <DialogBody className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="words">Description</Label>
          <textarea
            id="words"
            rows={3}
            className={textArea}
            value={words}
            onChange={(e) => setWords(e.target.value)}
          />
          <div className="flex flex-wrap gap-1.5">
            {IDEAS.map((idea) => (
              <Button
                key={idea}
                size="xs"
                variant="subtle"
                className="max-w-full"
                onClick={() => setWords(idea)}
              >
                <span className="truncate">{idea}</span>
              </Button>
            ))}
          </div>
        </div>
        <Button
          className="self-start"
          variant={takes ? "secondary" : "primary"}
          disabled={!words.trim()}
          onClick={() => {
            setTakes(takes + 1);
            setChosen(takes + 1);
          }}
        >
          {takes ? "Make another" : "Make the voice"}
        </Button>
        {takes > 0 && (
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1.5 text-[12.5px] font-medium">
              Listen and choose one
            </legend>
            {Array.from({ length: takes }, (_, i) => i + 1).map((take) => (
              <div key={take} className="flex items-center gap-2 text-[13px]">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Play voice ${take}`}
                >
                  <Play />
                </Button>
                <label className="flex flex-1 items-center gap-2 py-1">
                  <input
                    type="radio"
                    name="take"
                    className="accent-[var(--accent-text)]"
                    checked={chosen === take}
                    onChange={() => setChosen(take)}
                  />
                  Voice {take}
                </label>
              </div>
            ))}
          </fieldset>
        )}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="described-name">Name</Label>
          <Input
            id="described-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="New voice"
          />
        </div>
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          disabled={!takes}
          onClick={() =>
            onSave({
              id: crypto.randomUUID(),
              name: name.trim() || "New voice",
              about: `“${words.trim()}”`,
              model: "clone",
            })
          }
        >
          Save voice
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
