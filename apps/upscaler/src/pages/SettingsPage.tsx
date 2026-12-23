import {
  Button,
  SettingRow,
  SettingsSection,
  SUPPORT_TAGLINE,
  SupportLinks,
  Switch,
  ThemeSelect,
  useToast,
} from "@unmetered/ui";
import { FolderOpen } from "lucide-react";
import {
  errorText,
  openLogs,
  setGpu,
  setTheme,
  type AppInfo,
  type Settings,
} from "../api";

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
      <SettingsSection title="Enlarging">
        <SettingRow
          title="Use the graphics card"
          htmlFor="gpu"
          description="Much faster. Turn it off if results look wrong, or to keep the card free for other work."
        >
          <Switch
            id="gpu"
            checked={settings.gpu}
            onCheckedChange={(gpu) => void setGpu(gpu).then(onChange, fail)}
          />
        </SettingRow>
      </SettingsSection>
      <SettingsSection title="Help">
        <SettingRow
          title="Error logs"
          description="Stored only on this PC. They never contain your images or their names."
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
          title="Unmetered Upscaler"
          description="Free and open source (MIT). No account, no tracking."
        >
          <span className="tabular text-muted">Version {info.version}</span>
        </SettingRow>
      </SettingsSection>
    </>
  );
}
