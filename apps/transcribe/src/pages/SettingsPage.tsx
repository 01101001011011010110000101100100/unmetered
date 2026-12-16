import {
  Button,
  Select,
  SettingRow,
  SettingsSection,
  SUPPORT_TAGLINE,
  SupportLinks,
  Switch,
  ThemeSelect,
  useToast,
} from "@unmetered/ui";
import { FolderOpen } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  errorText,
  getMicrophones,
  openDocument,
  openLogs,
  setDictation,
  setMicrophone,
  setOptions,
  setTheme,
  type AppInfo,
  type DictationOptions,
  type Microphone,
  type Settings,
} from "../api";
import { ShortcutField } from "../ShortcutField";

export function SettingsPage({
  settings,
  info,
  onChange,
}: {
  settings: Settings;
  info: AppInfo;
  onChange: (settings: Settings) => void;
}) {
  const toast = useToast();
  const fail = (e: unknown) => toast({ tone: "error", title: errorText(e) });
  const [problem, setProblem] = useState(info.dictationProblem);
  const dictate = (change: Partial<DictationOptions>) =>
    void setDictation({ ...settings, ...change }).then((saved) => {
      setProblem(null);
      onChange(saved);
    }, fail);

  return (
    <>
      <h1 className="text-[20px] font-semibold">Settings</h1>
      {info.settingsReset && (
        <p
          role="status"
          className="rounded-lg border border-line bg-warning-soft px-3 py-2 text-warning"
        >
          Your saved settings couldn't be read, so the defaults are in use. The
          old file was kept as a backup.
        </p>
      )}
      <SettingsSection title="Appearance">
        <SettingRow title="Theme" description="System follows Windows.">
          <ThemeSelect
            value={settings.theme}
            onChange={(theme) => void setTheme(theme).then(onChange, fail)}
          />
        </SettingRow>
      </SettingsSection>
      <SettingsSection title="Microphone">
        <SettingRow
          title="Record and dictate with"
          htmlFor="microphone"
          description="Windows default follows the microphone chosen in Windows."
        >
          <MicrophoneSelect
            value={settings.microphone}
            onChange={(id) => void setMicrophone(id).then(onChange, fail)}
          />
        </SettingRow>
      </SettingsSection>
      <SettingsSection title="Dictation">
        <SettingRow
          title="Dictate into other apps"
          htmlFor="dictation"
          description="Press the shortcut, speak, and the text appears at your cursor. The app then keeps running next to the clock when you close its window."
        >
          <Switch
            id="dictation"
            checked={settings.dictation}
            onCheckedChange={(dictation) => dictate({ dictation })}
          />
        </SettingRow>
        <SettingRow
          title="Shortcut"
          htmlFor="shortcut"
          description="Click it and press the keys you want."
        >
          <ShortcutField
            id="shortcut"
            value={settings.shortcut}
            onChange={(shortcut) => dictate({ shortcut })}
          />
        </SettingRow>
        <SettingRow title="How it listens" htmlFor="hold">
          <Select
            id="hold"
            value={settings.hold ? "hold" : "press"}
            onChange={(e) => dictate({ hold: e.target.value === "hold" })}
          >
            <option value="press">Press to start and to finish</option>
            <option value="hold">Only while I hold the keys</option>
          </Select>
        </SettingRow>
        <SettingRow
          title="Show words while I speak"
          htmlFor="live-words"
          description="They appear on the dictation bar and can change until you finish. Needs a fast graphics card, and uses it more."
        >
          <Switch
            id="live-words"
            checked={settings.live_words}
            onCheckedChange={(live_words) => dictate({ live_words })}
          />
        </SettingRow>
        {problem && (
          <p role="alert" className="py-3 text-[12.5px] text-danger">
            Dictation is not working now. {problem}
          </p>
        )}
      </SettingsSection>
      <SettingsSection title="Transcribing">
        <SettingRow
          title="Use the graphics card"
          htmlFor="gpu"
          description="Much faster. Turn it off to keep the card free for games or other work. Applies to files you add from now on."
        >
          <Switch
            id="gpu"
            checked={settings.gpu}
            onCheckedChange={(gpu) =>
              void setOptions({ ...settings, gpu }).then(onChange, fail)
            }
          />
        </SettingRow>
      </SettingsSection>
      <SettingsSection title="Help">
        <SettingRow
          title="Error logs"
          description="Stored only on this PC. They never contain audio or text."
        >
          <Button size="sm" onClick={() => void openLogs().catch(fail)}>
            <FolderOpen aria-hidden="true" />
            Open folder
          </Button>
        </SettingRow>
      </SettingsSection>
      <SettingsSection title="Support Unmetered Labs">
        <p className="py-3 text-[12px] text-muted">{SUPPORT_TAGLINE}</p>
        <SupportLinks className="pb-1" />
      </SettingsSection>
      <SettingsSection title="About">
        <SettingRow
          title="Unmetered Transcribe"
          description="Free and open source (MIT). No account, no tracking."
        >
          <span className="tabular text-muted">Version {info.version}</span>
        </SettingRow>
        <SettingRow
          title="Privacy"
          description="Nothing you say, add or write leaves this PC."
        >
          <Button
            size="sm"
            aria-label="Open the privacy policy"
            onClick={() => void openDocument("privacy").catch(fail)}
          >
            Open
          </Button>
        </SettingRow>
        <SettingRow
          title="Licences"
          description="The free software this app is built with."
        >
          <Button
            size="sm"
            aria-label="Open the licences"
            onClick={() => void openDocument("licences").catch(fail)}
          >
            Open
          </Button>
        </SettingRow>
      </SettingsSection>
    </>
  );
}

function MicrophoneSelect({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  const [list, setList] = useState<Microphone[]>();
  const refresh = useCallback(
    () => getMicrophones().then(setList, () => setList((old) => old ?? [])),
    [],
  );
  // Microphones come and go, for example while Windows settings are open.
  useEffect(() => {
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  return (
    <Select
      id="microphone"
      className="w-56 shrink-0"
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value || null)}
    >
      <option value="">Windows default</option>
      {list?.map(({ id, name }) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
      {value && !list?.some((m) => m.id === value) && (
        <option value={value}>
          {list ? "Chosen microphone (not connected)" : "Loading"}
        </option>
      )}
    </Select>
  );
}
