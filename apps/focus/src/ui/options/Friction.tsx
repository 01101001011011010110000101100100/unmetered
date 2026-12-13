import { Button, Input, SettingRow, Switch, useToast } from "@unmetered/ui";
import { Info, KeyRound } from "lucide-react";
import { useEffect, useState } from "react";
import { LIMITS, type Friction } from "../../core/settings";
import { send, type Live } from "../state";
import { NumberField, Panel, Section, useSend } from "./fields";

export function FrictionSection({ live }: { live: Live }) {
  const run = useSend();
  const f = live.settings.friction;
  const locked = live.lock.locked;
  const set = (patch: Partial<Friction>) =>
    void run({ type: "updateSettings", patch: { friction: patch } });
  const [phrase, setPhrase] = useState(f.phrase);
  useEffect(() => setPhrase(f.phrase), [f.phrase]);

  return (
    <Section
      title="Friction"
      description="Optional speed bumps that make it harder to get around your own blocks in a weak moment."
    >
      <div
        role="note"
        className="flex items-start gap-2.5 rounded-xl border border-line bg-panel px-4 py-3 text-[12.5px] text-muted"
      >
        <Info
          className="mt-0.5 size-4 shrink-0 text-subtle"
          aria-hidden="true"
        />
        <p>
          This is friction, not a lock you can't open. Anyone who can use this
          browser can still turn off or remove the extension in{" "}
          <span className="font-medium text-fg">chrome://extensions</span>, and
          blocking doesn't apply in other browsers or apps.
        </p>
      </div>
      <fieldset disabled={locked} className="contents">
        <Panel title="Temporary unblock">
          <SettingRow
            title="Allow unblocking from the blocked page"
            description="Turn off to remove the unblock option entirely."
            htmlFor="allow-unblock"
          >
            <Switch
              id="allow-unblock"
              checked={f.allowUnblock}
              onCheckedChange={(allowUnblock) => set({ allowUnblock })}
            />
          </SettingRow>
          <SettingRow title="Unblock for" htmlFor="unblock-min">
            <NumberField
              id="unblock-min"
              label="Unblock length in minutes"
              value={f.unblockMinutes}
              min={LIMITS.unblockMinutes[0]}
              max={LIMITS.unblockMinutes[1]}
              suffix="min"
              disabled={!f.allowUnblock}
              onCommit={(unblockMinutes) => set({ unblockMinutes })}
            />
          </SettingRow>
          <SettingRow
            title="Wait before unblocking"
            description="A short pause to reconsider. 0 for none."
            htmlFor="wait"
          >
            <NumberField
              id="wait"
              label="Wait in seconds"
              value={f.waitSeconds}
              min={LIMITS.waitSeconds[0]}
              max={LIMITS.waitSeconds[1]}
              suffix="s"
              disabled={!f.allowUnblock}
              onCommit={(waitSeconds) => set({ waitSeconds })}
            />
          </SettingRow>
          <SettingRow
            title="Type a phrase to unblock"
            description="Pasting is turned off for the phrase."
            htmlFor="require-phrase"
          >
            <Switch
              id="require-phrase"
              checked={f.requirePhrase}
              disabled={!f.allowUnblock}
              onCheckedChange={(requirePhrase) => set({ requirePhrase })}
            />
          </SettingRow>
          {f.requirePhrase && f.allowUnblock && (
            <div className="py-3">
              <label htmlFor="phrase" className="text-[12.5px] font-medium">
                Phrase
              </label>
              <Input
                id="phrase"
                className="mt-1.5"
                maxLength={120}
                value={phrase}
                onChange={(e) => setPhrase(e.target.value)}
                onBlur={() =>
                  phrase.trim() && phrase !== f.phrase && set({ phrase })
                }
              />
            </div>
          )}
        </Panel>
        <Panel title="Lock">
          <SettingRow
            title="Lock during focus rounds"
            description="No unblocking, pausing, skipping or stopping, and no settings that loosen blocking, until the round ends."
            htmlFor="lock-focus"
          >
            <Switch
              id="lock-focus"
              checked={f.lockDuringFocus}
              onCheckedChange={(lockDuringFocus) => set({ lockDuringFocus })}
            />
          </SettingRow>
          <SettingRow
            title="Lock while a schedule is active"
            description="The same, for as long as any schedule is running."
            htmlFor="lock-schedule"
          >
            <Switch
              id="lock-schedule"
              checked={f.lockDuringSchedules}
              onCheckedChange={(lockDuringSchedules) =>
                set({ lockDuringSchedules })
              }
            />
          </SettingRow>
        </Panel>
      </fieldset>
      <PasswordPanel live={live} />
    </Section>
  );
}

function PasswordPanel({ live }: { live: Live }) {
  const toast = useToast();
  const has = live.password !== null;
  const [mode, setMode] = useState<"idle" | "set" | "remove">("idle");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const reset = () => {
    setMode("idle");
    setCurrent("");
    setNext("");
    setConfirm("");
    setError(null);
  };
  return (
    <Panel title="Password">
      <div className="flex flex-col gap-3 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <KeyRound className="size-4 text-muted" aria-hidden="true" />
          <p className="min-w-0 flex-1 text-[13px]">
            {has
              ? "A password protects your settings. Unlocking lasts 10 minutes."
              : "Require a password before settings can be changed. It is stored only as a salted hash on this device and can't be recovered."}
          </p>
          {mode === "idle" && (
            <span className="flex gap-2">
              <Button size="sm" onClick={() => setMode("set")}>
                {has ? "Change password" : "Set a password"}
              </Button>
              {has && (
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => setMode("remove")}
                >
                  Remove
                </Button>
              )}
            </span>
          )}
        </div>
        {mode !== "idle" && (
          <form
            className="flex flex-col gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (mode === "set" && next !== confirm)
                return setError("The new passwords don't match.");
              const r =
                mode === "set"
                  ? await send({ type: "setPassword", current, next })
                  : await send({ type: "removePassword", current });
              if (!r.ok) return setError(r.error);
              toast({
                title: mode === "set" ? "Password saved" : "Password removed",
                tone: "success",
              });
              reset();
            }}
          >
            {has && (
              <Input
                type="password"
                aria-label="Current password"
                placeholder="Current password"
                autoComplete="current-password"
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
              />
            )}
            {mode === "set" && (
              <>
                <Input
                  type="password"
                  aria-label="New password"
                  placeholder="New password (at least 4 characters)"
                  autoComplete="new-password"
                  value={next}
                  onChange={(e) => setNext(e.target.value)}
                />
                <Input
                  type="password"
                  aria-label="Repeat new password"
                  placeholder="Repeat new password"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </>
            )}
            {error && (
              <p role="alert" className="text-[12.5px] text-danger">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={reset}>
                Cancel
              </Button>
              <Button
                size="sm"
                type="submit"
                variant={mode === "remove" ? "danger" : "primary"}
              >
                {mode === "remove" ? "Remove password" : "Save password"}
              </Button>
            </div>
          </form>
        )}
      </div>
    </Panel>
  );
}
