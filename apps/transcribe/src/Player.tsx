import { Button, Select } from "@unmetered/ui";
import { Pause, Play, RotateCcw } from "lucide-react";
import { useState, type RefObject } from "react";
import { soundUrl } from "./api";
import { clock } from "./labels";

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
const BACK_S = 5;

/** Controls for the sound of a transcript. It stays at the bottom while the
 * text scrolls. */
export function Player({
  id,
  audio,
  onTime,
  onBroken,
}: {
  id: number;
  audio: RefObject<HTMLAudioElement | null>;
  onTime: (ms: number) => void;
  /** The file is gone, or of a type that the web view cannot play. */
  onBroken: () => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [length, setLength] = useState(0);
  const seek = (to: number) => {
    if (audio.current) audio.current.currentTime = to;
  };
  const toggle = () => {
    const sound = audio.current;
    if (!sound) return;
    // A failure is also reported by the `error` event.
    if (sound.paused) sound.play().catch(() => undefined);
    else sound.pause();
  };
  const update = () => {
    const now = audio.current?.currentTime ?? 0;
    setSeconds(now);
    onTime(now * 1000);
  };

  return (
    <section
      aria-label="Player"
      data-player
      className="sticky bottom-0 z-10 -mx-5 mt-auto -mb-6 flex items-center gap-2 border-t border-line bg-panel px-5 py-2.5 sm:-mx-8 sm:-mb-8 sm:px-8"
    >
      <audio
        ref={audio}
        src={soundUrl(id)}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={update}
        onSeeking={update}
        onDurationChange={(e) => {
          const { duration } = e.currentTarget;
          setLength(Number.isFinite(duration) ? duration : 0);
        }}
        onError={onBroken}
      />
      <Button
        size="icon"
        variant="primary"
        aria-label={playing ? "Pause" : "Play"}
        onClick={toggle}
      >
        {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
      </Button>
      <Button
        size="icon"
        variant="ghost"
        aria-label={`Back ${BACK_S} seconds`}
        onClick={() => seek(Math.max(0, seconds - BACK_S))}
      >
        <RotateCcw aria-hidden="true" />
      </Button>
      <span className="tabular shrink-0 text-[12px] text-muted">
        {clock(seconds * 1000)} / {clock(length * 1000)}
      </span>
      <input
        type="range"
        aria-label="Position"
        aria-valuetext={clock(seconds * 1000)}
        min={0}
        max={Math.max(1, Math.ceil(length))}
        value={seconds}
        step="any"
        onChange={(e) => seek(Number(e.target.value))}
        onKeyDown={(e) => {
          const by = { ArrowLeft: -BACK_S, ArrowRight: BACK_S }[e.key];
          if (!by) return;
          e.preventDefault();
          seek(Math.min(length, Math.max(0, seconds + by)));
        }}
        className="h-5 min-w-0 flex-1 cursor-pointer accent-[var(--ring)]"
      />
      <Select
        aria-label="Speed"
        className="h-7 w-auto shrink-0 text-[12.5px]"
        defaultValue={1}
        onChange={(e) => {
          if (audio.current)
            audio.current.playbackRate = Number(e.target.value);
        }}
      >
        {SPEEDS.map((speed) => (
          <option key={speed} value={speed}>
            {speed}×
          </option>
        ))}
      </Select>
    </section>
  );
}
