import { useEffect, useMemo, useRef, useState } from "react";
import { soundUrl } from "./api";

export interface Sound {
  /** What is loaded: the id of a speech or "sample-" and that of a voice. */
  name?: string;
  playing: boolean;
  seconds: number;
  length: number;
}

const NOTHING: Sound = { playing: false, seconds: 0, length: 0 };

/** Plays one sound at a time, also while the page changes. */
export function useSound(onBroken: () => void) {
  const [sound, setSound] = useState(NOTHING);
  const broken = useRef(onBroken);
  useEffect(() => {
    broken.current = onBroken;
  });
  const audio = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    const element = new Audio();
    audio.current = element;
    const update = () =>
      setSound((s) => ({
        ...s,
        playing: !element.paused && !element.ended,
        seconds: element.currentTime,
        length: Number.isFinite(element.duration) ? element.duration : 0,
      }));
    const events = [
      "play",
      "pause",
      "ended",
      "timeupdate",
      "seeking",
      "durationchange",
    ];
    for (const event of events) element.addEventListener(event, update);
    const fail = () => {
      if (!element.hasAttribute("src")) return; // closed on purpose
      setSound(NOTHING);
      broken.current();
    };
    element.addEventListener("error", fail);
    return () => {
      for (const event of events) element.removeEventListener(event, update);
      element.removeEventListener("error", fail);
      element.pause();
    };
  }, []);

  const actions = useMemo(() => {
    // A failure is also reported by the `error` event.
    const start = () => void audio.current?.play().catch(() => undefined);
    return {
      play(name: string, from = 0) {
        if (!audio.current) return;
        audio.current.src = soundUrl(name);
        // Before the sound is loaded, this is where it will start.
        audio.current.currentTime = from;
        setSound({ ...NOTHING, name });
        start();
      },
      resume: start,
      pause: () => audio.current?.pause(),
      seek(seconds: number) {
        if (audio.current) audio.current.currentTime = seconds;
      },
      /** Also lets go of the file, so that it can be deleted. */
      close() {
        audio.current?.pause();
        audio.current?.removeAttribute("src");
        audio.current?.load();
        setSound(NOTHING);
      },
    };
  }, []);

  return { sound, ...actions };
}

export type Player = ReturnType<typeof useSound>;
