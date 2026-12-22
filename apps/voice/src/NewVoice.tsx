import {
  Button,
  Checkbox,
  cn,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  Input,
  Label,
  Progress,
} from "@unmetered/ui";
import { clock } from "@unmetered/ui/time";
import { FilePlus2, Mic, Pause, Play, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  addSample,
  cancelMaking,
  describeVoice,
  dropSamples,
  errorText,
  getSample,
  saveVoice,
  startSample,
  stopSample,
  type Recording,
  type Sample,
  type Voice,
} from "./api";
import { readSound } from "./readSound";
import type { Player } from "./sound";

export type NewVoiceKind = "clone" | "describe";

const POLL_MS = 150;
/** Long enough to start talking before a muted microphone is suspected. */
const SILENT_MS = 3000;
/** Also checked by the app. */
const MAX_NAME = 60;
const MAX_DESCRIPTION = 500;

const textArea =
  "w-full resize-none rounded-md border border-control bg-surface px-2.5 py-2 text-[13px] text-fg placeholder:text-subtle focus-visible:outline-2 focus-visible:outline-[var(--ring)]";

interface Props {
  player: Player;
  onSaved: (voice: Voice) => void;
  onClose: () => void;
}

export function NewVoice({
  kind,
  ...props
}: Props & { kind: NewVoiceKind | undefined }) {
  const { close } = props.player;
  const leave = () => {
    close(); // lets go of the file, so that it can be deleted
    void dropSamples();
    props.onClose();
  };
  return (
    <Dialog open={kind !== undefined} onOpenChange={(open) => !open && leave()}>
      {kind === "clone" && <Clone {...props} onClose={leave} />}
      {kind === "describe" && <Describe {...props} onClose={leave} />}
    </Dialog>
  );
}

/** Saves a sample as a voice and reports what went wrong. */
function useSave({ player, onSaved }: Props) {
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string>();
  const save = (...voice: Parameters<typeof saveVoice>) => {
    player.close();
    setSaving(true);
    saveVoice(...voice).then(
      (saved) => {
        void dropSamples();
        onSaved(saved);
      },
      (e) => {
        setProblem(errorText(e));
        setSaving(false);
      },
    );
  };
  return { saving, problem, setProblem, save };
}

function Clone(props: Props) {
  const { player, onClose } = props;
  const [sample, setSample] = useState<Sample>();
  const [recording, setRecording] = useState<Recording>();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const [name, setName] = useState("");
  const [allowed, setAllowed] = useState(false);
  const { saving, problem, setProblem, save } = useSave(props);
  const file = useRef<HTMLInputElement>(null);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setProblem(undefined);
    try {
      await action();
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const take = (next: Sample) => {
    setSample(next);
    setSaid("");
  };
  const start = () =>
    run(async () => {
      player.close();
      setSample(undefined);
      setRecording((await startSample()).recording ?? undefined);
    });
  const stop = useCallback(async () => {
    setRecording(undefined);
    setBusy(true);
    try {
      setSample(await stopSample());
      setSaid("");
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setBusy(false);
    }
  }, [setProblem]);
  const open = (chosen: File | undefined) => {
    if (chosen)
      void run(async () => {
        player.close();
        setSample(undefined);
        take(await addSample(await readSound(chosen)));
      });
  };

  const active = recording !== undefined;
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      void getSample().then((status) => {
        // It also ends by itself, at the longest length.
        if (status.recording) setRecording(status.recording);
        else void stop();
      });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [active, stop]);

  const silent =
    recording && !recording.heard && recording.elapsedMs > SILENT_MS;
  return (
    <DialogContent
      title="Clone a voice"
      description="Use 3 to 20 seconds of one person speaking clearly, without music."
    >
      <DialogBody className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          {recording ? (
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => void stop()}
            >
              <Square aria-hidden="true" /> Stop
            </Button>
          ) : (
            <Button
              variant={sample ? "secondary" : "primary"}
              disabled={busy || saving}
              onClick={() => void start()}
            >
              <Mic aria-hidden="true" />
              {sample ? "Record again" : "Record"}
            </Button>
          )}
          <Button
            disabled={busy || saving || active}
            onClick={() => file.current?.click()}
          >
            <FilePlus2 aria-hidden="true" /> Choose a file
          </Button>
          <input
            ref={file}
            type="file"
            aria-label="Sound file"
            accept="audio/*,video/mp4,.m4a,.opus"
            hidden
            onChange={(e) => {
              open(e.target.files?.[0]);
              e.target.value = ""; // so the same file can be opened again
            }}
          />
          {sample && (
            <span className="ml-auto flex items-center gap-1 text-[12.5px] text-muted">
              <PlayButton
                name={`draft-${sample.id}`}
                label="sample"
                player={player}
              />
              <span className="tabular">{clock(sample.durationMs)}</span>
            </span>
          )}
        </div>
        {recording && (
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="size-2.5 shrink-0 rounded-full bg-[var(--danger)]"
            />
            <div className="min-w-0 flex-1">
              <p className="tabular text-[13px] font-medium">
                Recording {clock(recording.elapsedMs)}
              </p>
              <p
                role="status"
                className={cn(
                  "truncate text-[12px] text-muted",
                  silent && "whitespace-normal text-danger",
                )}
              >
                {silent
                  ? "No sound yet. Check that the microphone is not muted."
                  : recording.microphone || "Microphone"}
              </p>
            </div>
            <div
              aria-hidden="true"
              className="h-1.5 w-24 overflow-hidden rounded-full bg-[var(--control-border)]"
            >
              <div
                className="h-full origin-left bg-[var(--accent)] transition-transform duration-150"
                style={{ transform: `scaleX(${recording.level})` }}
              />
            </div>
          </div>
        )}
        {sample && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="said">What is said in the sample (optional)</Label>
            <textarea
              id="said"
              rows={2}
              className={textArea}
              value={said}
              onChange={(e) => setSaid(e.target.value)}
              placeholder="Type the exact words. This brings the voice closer."
            />
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="clone-name">Name</Label>
          <Input
            id="clone-name"
            value={name}
            maxLength={MAX_NAME}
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
        <Problem text={problem} />
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          disabled={!sample || !allowed || busy || saving}
          onClick={() =>
            sample && save(sample.id, name.trim() || "My voice", said, allowed)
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

function Describe(props: Props) {
  const { player, onClose } = props;
  const [words, setWords] = useState("");
  const [name, setName] = useState("");
  const [samples, setSamples] = useState<Sample[]>([]);
  const [chosen, setChosen] = useState<number>();
  const [making, setMaking] = useState(false);
  const { saving, problem, setProblem, save } = useSave(props);
  const cancelled = useRef(false);

  const make = () => {
    cancelled.current = false;
    setMaking(true);
    setProblem(undefined);
    describeVoice(words)
      .then(
        (sample) => {
          setSamples((all) => [...all, sample]);
          setChosen(sample.id);
          player.play(`draft-${sample.id}`);
        },
        (e) => cancelled.current || setProblem(errorText(e)),
      )
      .finally(() => setMaking(false));
  };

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
            maxLength={MAX_DESCRIPTION}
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
        {making ? (
          <div className="flex items-end gap-3">
            <Progress className="flex-1" label="Making the voice" />
            <Button
              size="sm"
              onClick={() => {
                cancelled.current = true;
                void cancelMaking();
              }}
            >
              Stop
            </Button>
          </div>
        ) : (
          <Button
            className="self-start"
            variant={samples.length ? "secondary" : "primary"}
            disabled={!words.trim() || saving}
            onClick={make}
          >
            {samples.length ? "Make another" : "Make the voice"}
          </Button>
        )}
        <p className="text-[12px] text-subtle">
          Your PC makes the voice, so nothing is sent anywhere. How long it
          takes depends on your PC.
        </p>
        {samples.length > 0 && (
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1.5 text-[12.5px] font-medium">
              Listen and choose one
            </legend>
            {samples.map(({ id }, i) => (
              <div key={id} className="flex items-center gap-2 text-[13px]">
                <PlayButton
                  name={`draft-${id}`}
                  label={`voice ${i + 1}`}
                  player={player}
                />
                <label className="flex flex-1 items-center gap-2 py-1">
                  <input
                    type="radio"
                    name="sample"
                    className="accent-[var(--accent-text)]"
                    checked={chosen === id}
                    onChange={() => setChosen(id)}
                  />
                  Voice {i + 1}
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
            maxLength={MAX_NAME}
            onChange={(e) => setName(e.target.value)}
            placeholder="New voice"
          />
        </div>
        <Problem text={problem} />
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          disabled={chosen === undefined || making || saving}
          onClick={() =>
            chosen !== undefined &&
            save(chosen, name.trim() || "New voice", "", true)
          }
        >
          Save voice
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

function PlayButton({
  name,
  label,
  player,
}: {
  name: string;
  label: string;
  player: Player;
}) {
  const playing = player.sound.playing && player.sound.name === name;
  return (
    <Button
      size="icon-sm"
      variant="ghost"
      aria-label={playing ? `Stop ${label}` : `Play ${label}`}
      onClick={() => (playing ? player.pause() : player.play(name))}
    >
      {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
    </Button>
  );
}

const Problem = ({ text }: { text: string | undefined }) =>
  text ? (
    <p role="alert" className="text-[12.5px] text-danger">
      {text}
    </p>
  ) : null;
