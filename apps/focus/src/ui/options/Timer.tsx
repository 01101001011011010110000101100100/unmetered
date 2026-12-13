import { Button, Segmented, SettingRow, Switch } from "@unmetered/ui";
import { Volume2 } from "lucide-react";
import { LIMITS, type TimerConfig } from "../../core/settings";
import type { Live } from "../state";
import { NumberField, Panel, Section, useSend } from "./fields";

export function TimerSection({ live }: { live: Live }) {
  const run = useSend();
  const t = live.settings.timer;
  const disabled = live.lock.locked;
  const set = (patch: Partial<TimerConfig>) =>
    void run({ type: "updateSettings", patch: { timer: patch } });
  const totalFocus = t.focusMinutes * t.rounds;
  const breaks = Array.from({ length: t.rounds - 1 }, (_, i) =>
    t.longBreakEvery > 0 && (i + 1) % t.longBreakEvery === 0
      ? t.longBreakMinutes
      : t.breakMinutes,
  ).reduce((a, b) => a + b, 0);

  return (
    <Section
      title="Focus timer"
      description={`A session is ${t.rounds} focus ${t.rounds === 1 ? "round" : "rounds"} with breaks in between: ${totalFocus} min of focus, about ${totalFocus + breaks} min in all. Changes apply to the next session.`}
    >
      <fieldset disabled={disabled} className="contents">
        <Panel title="Rounds">
          <SettingRow title="Focus length" htmlFor="focus-len">
            <NumberField
              id="focus-len"
              label="Focus length in minutes"
              value={t.focusMinutes}
              min={LIMITS.focusMinutes[0]}
              max={LIMITS.focusMinutes[1]}
              suffix="min"
              disabled={disabled}
              onCommit={(focusMinutes) => set({ focusMinutes })}
            />
          </SettingRow>
          <SettingRow title="Break length" htmlFor="break-len">
            <NumberField
              id="break-len"
              label="Break length in minutes"
              value={t.breakMinutes}
              min={LIMITS.breakMinutes[0]}
              max={LIMITS.breakMinutes[1]}
              suffix="min"
              disabled={disabled}
              onCommit={(breakMinutes) => set({ breakMinutes })}
            />
          </SettingRow>
          <SettingRow title="Rounds per session" htmlFor="rounds">
            <NumberField
              id="rounds"
              label="Rounds per session"
              value={t.rounds}
              min={LIMITS.rounds[0]}
              max={LIMITS.rounds[1]}
              disabled={disabled}
              onCommit={(rounds) => set({ rounds })}
            />
          </SettingRow>
          <SettingRow
            title="Long break"
            description="Taken instead of a short break after every few rounds. 0 turns it off."
            htmlFor="long-every"
          >
            <span className="flex flex-wrap items-center justify-end gap-2 text-[12px] text-muted">
              every
              <NumberField
                id="long-every"
                label="Long break after every N rounds"
                value={t.longBreakEvery}
                min={LIMITS.longBreakEvery[0]}
                max={LIMITS.longBreakEvery[1]}
                suffix="rounds,"
                disabled={disabled}
                onCommit={(longBreakEvery) => set({ longBreakEvery })}
              />
              <NumberField
                label="Long break length in minutes"
                value={t.longBreakMinutes}
                min={LIMITS.longBreakMinutes[0]}
                max={LIMITS.longBreakMinutes[1]}
                suffix="min"
                disabled={disabled || t.longBreakEvery === 0}
                onCommit={(longBreakMinutes) => set({ longBreakMinutes })}
              />
            </span>
          </SettingRow>
        </Panel>
        <Panel title="During focus">
          <SettingRow
            title="Blocking"
            description="Breaks never block, unless a schedule or “Always block” does."
          >
            <Segmented
              size="sm"
              label="List used during focus"
              value={t.list}
              onValueChange={(list) => set({ list })}
              options={[
                { value: "block", label: "Block list" },
                { value: "allow", label: "Allow list only" },
              ]}
            />
          </SettingRow>
          <SettingRow
            title="Start the next phase automatically"
            description="Off: the timer waits for you after each focus round and break."
            htmlFor="auto"
          >
            <Switch
              id="auto"
              checked={t.autoStart}
              disabled={disabled}
              onCheckedChange={(autoStart) => set({ autoStart })}
            />
          </SettingRow>
        </Panel>
        <Panel title="When a phase ends">
          <SettingRow
            title="Show a notification"
            description="Uses your system's notifications. Chrome or the system may have them turned off."
            htmlFor="notify"
          >
            <Switch
              id="notify"
              checked={t.notify}
              disabled={disabled}
              onCheckedChange={(notify) => set({ notify })}
            />
          </SettingRow>
          <SettingRow
            title="Play a chime"
            description="A short tone made on your device."
            htmlFor="sound"
          >
            <span className="flex items-center gap-2">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void run({ type: "previewSound" })}
              >
                <Volume2 aria-hidden="true" />
                Preview
              </Button>
              <Switch
                id="sound"
                checked={t.sound}
                disabled={disabled}
                onCheckedChange={(sound) => set({ sound })}
              />
            </span>
          </SettingRow>
        </Panel>
      </fieldset>
    </Section>
  );
}
