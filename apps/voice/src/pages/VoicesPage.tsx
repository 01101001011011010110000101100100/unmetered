import {
  Button,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  useToast,
} from "@unmetered/ui";
import { size } from "@unmetered/ui/model-card";
import { ChevronDown, Download, Mic, Plus, WandSparkles } from "lucide-react";
import { useState } from "react";
import {
  deleteVoice,
  errorText,
  getVoices,
  type Model,
  type ModelId,
  type Voice,
} from "../api";
import { MODELS } from "../labels";
import { NewVoice, type NewVoiceKind } from "../NewVoice";
import type { Player } from "../sound";
import { VoiceList } from "../Voices";

export function VoicesPage({
  voices,
  models,
  player,
  selected,
  onVoices,
  onUse,
  onModels,
}: {
  voices: Voice[];
  models: Model[];
  player: Player;
  selected: string;
  onVoices: (voices: Voice[]) => void;
  onUse: (voice: Voice) => void;
  onModels: () => void;
}) {
  const toast = useToast();
  const [making, setMaking] = useState<NewVoiceKind>();
  const [deleting, setDeleting] = useState<Voice>();
  /** A model that has to be downloaded first. */
  const [missing, setMissing] = useState<Model>();
  const installed = models.filter((m) => m.installed).map((m) => m.id);
  const cloning: ModelId[] = ["cloning", "cloning-small", "languages"];
  const reload = () => getVoices().then(onVoices);

  const create = (kind: NewVoiceKind) => {
    const has = (ids: ModelId[]) => ids.some((id) => installed.includes(id));
    const need =
      kind === "describe" && !has(["description"])
        ? "description"
        : has(cloning)
          ? undefined
          : "cloning";
    if (need) setMissing(models.find((m) => m.id === need));
    else setMaking(kind);
  };

  return (
    <>
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-[20px] font-semibold">Voices</h1>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="primary">
              <Plus aria-hidden="true" />
              New voice
              <ChevronDown aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => create("clone")}>
              <Mic aria-hidden="true" /> Clone a voice
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => create("describe")}>
              <WandSparkles aria-hidden="true" /> Describe a voice
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      {missing && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-panel px-4 py-3"
        >
          <p className="text-[13px] text-muted">
            This needs the model {MODELS[missing.id].name}.
          </p>
          <Button variant="primary" onClick={onModels}>
            <Download aria-hidden="true" />
            Get {MODELS[missing.id].name} ({size(missing.bytes)})
          </Button>
        </div>
      )}
      <VoiceList
        voices={voices}
        installed={installed}
        player={player}
        action="Use"
        selected={selected}
        onUse={onUse}
        onDelete={setDeleting}
      />
      <NewVoice
        kind={making}
        player={player}
        onClose={() => setMaking(undefined)}
        onSaved={(voice) => {
          setMaking(undefined);
          toast({ tone: "success", title: `${voice.name} is ready` });
          void reload().then(() => onUse(voice));
        }}
      />
      <ConfirmDialog
        open={deleting !== undefined}
        onOpenChange={(open) => !open && setDeleting(undefined)}
        title={deleting ? `Delete ${deleting.name}?` : ""}
        description="The voice and its sample are deleted. Speech that was already made stays."
        confirmLabel="Delete"
        onConfirm={() => {
          if (!deleting) return;
          if (player.sound.name === `sample-${deleting.id}`) player.close();
          void deleteVoice(deleting.id).then(reload, (e) =>
            toast({ tone: "error", title: errorText(e) }),
          );
        }}
      />
    </>
  );
}
