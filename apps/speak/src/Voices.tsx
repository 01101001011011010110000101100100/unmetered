import {
  Badge,
  Button,
  Input,
  Segmented,
  Spinner,
  useToast,
} from "@unmetered/ui";
import { Pause, Play, Search, Trash2 } from "lucide-react";
import { useState } from "react";
import { errorText, makeSample, type ModelId, type Voice } from "./api";
import { GROUPS } from "./labels";
import type { Player } from "./sound";

const MINE: { model?: ModelId; title: string }[] = [{ title: "My voices" }];

/** Voices to listen to and choose from. */
export function VoiceList({
  voices,
  installed,
  player,
  action,
  selected,
  onUse,
  onDelete,
}: {
  voices: Voice[];
  installed: ModelId[];
  player: Player;
  action: string;
  selected?: string;
  onUse: (voice: Voice) => void;
  /** For own voices. */
  onDelete?: (voice: Voice) => void;
}) {
  const toast = useToast();
  const [query, setQuery] = useState("");
  const own = voices.filter((v) => v.origin !== "ready");
  const [shown, setShown] = useState<"ready" | "mine">(() =>
    own.some((v) => v.id === selected) ? "mine" : "ready",
  );
  const [preparing, setPreparing] = useState<string>();
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = voices.filter((v) => {
    if ((v.origin !== "ready") !== (shown === "mine")) return false;
    const about = `${v.name} ${v.about}`.toLowerCase().split(" ");
    return words.every((word) => about.some((w) => w.startsWith(word)));
  });

  const listen = async (voice: Voice) => {
    setPreparing(voice.id);
    try {
      await makeSample(voice.id);
      player.play(`sample-${voice.id}`);
    } catch (e) {
      toast({ tone: "error", title: errorText(e) });
    } finally {
      setPreparing(undefined);
    }
  };

  return (
    <>
      <Segmented
        label="Voices"
        className="self-start"
        value={shown}
        onValueChange={setShown}
        options={[
          { value: "ready", label: "Ready-made" },
          { value: "mine", label: `Mine (${own.length})` },
        ]}
      />
      <div className="relative">
        <Search
          className="pointer-events-none absolute top-2 left-2.5 size-4 text-subtle"
          aria-hidden="true"
        />
        <Input
          aria-label="Search voices"
          placeholder="Search, for example “British”"
          className="pl-8"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {shown === "ready" && (
        <p className="text-[12.5px] text-muted">
          Your PC makes each preview the first time you play it. This keeps the
          app small and works offline. How long it takes depends on your PC;
          after that, it plays at once.
        </p>
      )}
      <div className="min-h-0 overflow-y-auto">
        {(shown === "mine" ? MINE : GROUPS).map(({ model, title }) => {
          const group = found.filter((v) => !model || v.models[0] === model);
          if (!group.length) return null;
          return (
            <section key={title} aria-label={title} className="mb-4">
              {shown === "ready" && (
                <h2 className="mb-1 text-[12.5px] text-muted">{title}</h2>
              )}
              <ul className="divide-y divide-[var(--border)]">
                {group.map((v) => {
                  const playing =
                    player.sound.playing &&
                    player.sound.name === `sample-${v.id}`;
                  return (
                    <li key={v.id} className="flex items-center gap-3 py-1.5">
                      {/* Without the model there is nothing to listen to. */}
                      {(v.origin !== "ready" ||
                        v.models.some((m) => installed.includes(m))) && (
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={
                            playing ? `Stop ${v.name}` : `Listen to ${v.name}`
                          }
                          disabled={preparing !== undefined}
                          onClick={() =>
                            playing ? player.pause() : void listen(v)
                          }
                        >
                          {preparing === v.id ? (
                            <Spinner label={`Preparing ${v.name}`} />
                          ) : playing ? (
                            <Pause aria-hidden="true" />
                          ) : (
                            <Play aria-hidden="true" />
                          )}
                        </Button>
                      )}
                      <div className="min-w-0 flex-1 text-[13px]">
                        <span className="font-medium">{v.name}</span>
                        <span className="block truncate text-[12px] text-muted">
                          {v.about}
                        </span>
                      </div>
                      {v.id === selected ? (
                        <Badge tone="accent">Chosen</Badge>
                      ) : (
                        <Button
                          size="sm"
                          aria-label={`${action} ${v.name}`}
                          onClick={() => onUse(v)}
                        >
                          {action}
                        </Button>
                      )}
                      {onDelete && v.origin !== "ready" && (
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`Delete ${v.name}`}
                          onClick={() => onDelete(v)}
                        >
                          <Trash2 aria-hidden="true" />
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
        {found.length === 0 && (
          <p className="py-8 text-center text-[13px] text-muted">
            {shown === "mine" && !own.length
              ? "You have no own voices yet. Make one on the Voices page."
              : "No voice matches."}
          </p>
        )}
      </div>
    </>
  );
}
