import { EmptyState } from "@unmetered/ui";
import { AudioLines } from "lucide-react";

export function Home() {
  return (
    <>
      <h1 className="text-[20px] font-semibold">Transcribe</h1>
      <div className="grid flex-1 place-items-center">
        <EmptyState
          icon={<AudioLines />}
          title="This early build can't transcribe yet"
        >
          Speech models and audio files come in the next versions. You can
          already choose your theme in Settings.
        </EmptyState>
      </div>
    </>
  );
}
