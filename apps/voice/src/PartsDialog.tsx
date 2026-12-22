import {
  Button,
  cn,
  Dialog,
  DialogContent,
  Progress,
  Spinner,
  Tip,
  useToast,
} from "@unmetered/ui";
import { clock } from "@unmetered/ui/time";
import { Pause, Pencil, Play } from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import {
  cancelMaking,
  errorText,
  getPieces,
  redoPiece,
  type Piece,
  type Speech,
} from "./api";
import type { Player } from "./sound";

/** The parts of a speech: to play from one, or to make one again. */
export function PartsDialog({
  speech,
  player,
  busy,
  onChanged,
  onClose,
}: {
  speech: Speech;
  player: Player;
  /** Another speech is being made. */
  busy: boolean;
  onChanged: () => void;
  onClose: () => void;
}) {
  const { id } = speech;
  const toast = useToast();
  const [pieces, setPieces] = useState<Piece[] | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [making, setMaking] = useState(false);
  const cancelled = useRef(false);
  const name = String(id);
  const { sound, play, pause, resume, seek, close } = player;

  useEffect(() => {
    getPieces(id).then(setPieces, (e) => {
      toast({ tone: "error", title: errorText(e) });
      onClose();
    });
  }, [id, toast, onClose]);

  const loaded = sound.name === name;
  const at = sound.seconds * 1000;
  const current =
    loaded && pieces
      ? pieces.findIndex((p) => p.endMs !== null && at < p.endMs)
      : -1;

  const listen = (i: number) => {
    const start = (pieces?.[i]?.startMs ?? 0) / 1000;
    if (i === current && sound.playing) return pause();
    if (i === current) return resume();
    if (!loaded) return play(name, start);
    seek(start);
    resume();
  };
  // The same function each time, so that only changed rows are drawn again.
  // Back to where the keyboard was before the part was edited.
  const list = useRef<HTMLOListElement>(null);
  const edited = useRef<number | null>(null);
  useEffect(() => {
    if (editing === null && edited.current !== null)
      list.current?.children[edited.current]
        ?.querySelector<HTMLElement>("button:last-of-type")
        ?.focus();
    edited.current = editing;
  }, [editing]);

  const latest = useRef(listen);
  useEffect(() => {
    latest.current = listen;
  });
  const onListen = useCallback((i: number) => latest.current(i), []);

  const redo = (i: number, text: string) => {
    close(); // the sound is about to be replaced
    cancelled.current = false;
    setMaking(true);
    void redoPiece(id, i, text)
      .then(
        (next) => {
          setPieces(next);
          setEditing(null);
          onChanged();
          play(name, (next[i]?.startMs ?? 0) / 1000);
        },
        (e) => {
          if (!cancelled.current) toast({ tone: "error", title: errorText(e) });
        },
      )
      .finally(() => setMaking(false));
  };
  const stop = () => {
    cancelled.current = true;
    void cancelMaking();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return;
        if (making) stop();
        onClose();
      }}
    >
      <DialogContent
        title="Parts"
        description="Play from any part. If one sounds wrong, change its words or say it again. The rest stays as it is."
        className="w-[min(640px,calc(100vw-32px))]"
      >
        {pieces ? (
          <ol ref={list} className="min-h-0 flex-1 overflow-y-auto p-2">
            {pieces.map((piece, i) =>
              editing === i ? (
                <Editor
                  key={i}
                  piece={piece}
                  making={making}
                  busy={busy}
                  onRedo={(text) => redo(i, text)}
                  onStop={stop}
                  onClose={() => setEditing(null)}
                />
              ) : (
                <PartRow
                  key={i}
                  index={i}
                  piece={piece}
                  current={i === current}
                  playing={i === current && sound.playing}
                  locked={making}
                  onListen={onListen}
                  onEdit={setEditing}
                />
              ),
            )}
          </ol>
        ) : (
          <div className="grid place-items-center p-8">
            <Spinner label="Loading the parts" />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

const PartRow = memo(function PartRow({
  index,
  piece,
  current,
  playing,
  locked,
  onListen,
  onEdit,
}: {
  index: number;
  piece: Piece;
  current: boolean;
  playing: boolean;
  locked: boolean;
  onListen: (index: number) => void;
  onEdit: (index: number) => void;
}) {
  const made = piece.endMs !== null;
  return (
    <li
      aria-current={current || undefined}
      className={cn(
        "flex items-start gap-2 rounded-md px-2 py-1.5 [contain-intrinsic-size:auto_48px] [content-visibility:auto]",
        current ? "bg-active" : "hover:bg-hover",
      )}
    >
      <Button
        size="icon-sm"
        variant="ghost"
        disabled={!made || locked}
        aria-label={playing ? "Pause" : `Play from part ${index + 1}`}
        onClick={() => onListen(index)}
      >
        {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
      </Button>
      <span className="tabular w-12 shrink-0 pt-1 text-right text-[12px] text-subtle">
        {made ? clock(piece.startMs) : "–"}
      </span>
      <p
        className={cn(
          "min-w-0 flex-1 pt-0.5 text-[13px] leading-relaxed [overflow-wrap:anywhere]",
          !made && "text-subtle",
        )}
      >
        {piece.text}
        {!made && <span className="sr-only"> (not made yet)</span>}
      </p>
      {made && (
        <Tip label="Change or say again">
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={locked}
            aria-label={`Change part ${index + 1} or say it again`}
            onClick={() => onEdit(index)}
          >
            <Pencil aria-hidden="true" />
          </Button>
        </Tip>
      )}
    </li>
  );
});

/** Also checked by the app. */
const MAX_PIECE_CHARS = 1000;

function Editor({
  piece,
  making,
  busy,
  onRedo,
  onStop,
  onClose,
}: {
  piece: Piece;
  making: boolean;
  busy: boolean;
  onRedo: (text: string) => void;
  onStop: () => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(piece.text);
  return (
    <li className="my-1 flex flex-col gap-3 rounded-md border border-line p-3">
      <textarea
        autoFocus
        aria-label="Words of this part"
        rows={3}
        maxLength={MAX_PIECE_CHARS}
        readOnly={making}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="block w-full resize-y rounded-md border border-line bg-transparent px-3 py-2 text-[13px] leading-relaxed"
      />
      {making ? (
        <div className="flex items-end gap-3">
          <Progress className="flex-1" label="Saying it again" />
          <Button size="sm" onClick={onStop}>
            Stop
          </Button>
        </div>
      ) : (
        <div className="flex items-center justify-end gap-2">
          {busy && (
            <p className="mr-auto text-[12px] text-muted">
              Wait until the other speech is done.
            </p>
          )}
          <Button size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={busy || !text.trim()}
            onClick={() => onRedo(text)}
          >
            Say it again
          </Button>
        </div>
      )}
    </li>
  );
}
