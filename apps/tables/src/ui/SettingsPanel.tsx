import {
  Button,
  ConfirmDialog,
  Progress,
  Segmented,
  Select,
  SUPPORT_TAGLINE,
  SettingRow,
  SupportLinks,
  Switch,
  ThemeSelect,
  useToast,
} from "@unmetered/ui";
import { HardDrive, ShieldCheck } from "lucide-react";
import { useId, useState } from "react";
import { FORMAT_LABELS, type ExportFormat } from "../export";
import { clearCaptures } from "../storage/captures";
import { formatBytes } from "../storage/db";
import { errorMessage, plural } from "./lib/format";
import { useExportSettings, useTheme } from "./lib/hooks";
import { SIDEBAR_PRESETS, usePaneWidth } from "./lib/layout";
import { useCaptures } from "./lib/useCaptures";

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-1">
      <h2 className="text-[11px] font-semibold uppercase tracking-wide text-subtle">
        {title}
      </h2>
      <div className="divide-y divide-[var(--border)] rounded-lg border border-line bg-surface px-4">
        {children}
      </div>
    </section>
  );
}

export function SettingsPanel() {
  const id = useId();
  const [theme, setTheme] = useTheme();
  const [settings, setSettings] = useExportSettings();
  const { captures, usage } = useCaptures();
  const [confirm, setConfirm] = useState(false);
  const [sidebarWidth, setSidebarWidth] = usePaneWidth("sidebar");
  const toast = useToast();
  const update = (patch: Partial<typeof settings>) =>
    setSettings({ ...settings, ...patch });
  const version = browser.runtime.getManifest().version;
  const saved = captures?.reduce((sum, capture) => sum + capture.bytes, 0) ?? 0;
  return (
    <div className="mx-auto w-full max-w-[620px] space-y-5 px-5 py-5">
      <Section title="Appearance">
        <SettingRow
          title="Theme"
          description="System follows your device setting."
        >
          <ThemeSelect
            value={theme}
            onChange={(next) => {
              if (!setTheme(next))
                toast({
                  tone: "error",
                  title: "Theme could not be saved on this device.",
                });
            }}
          />
        </SettingRow>
        <SettingRow
          title="Workspace sidebar"
          description="Or drag the sidebar's edge. Double-click it to reset."
        >
          <Segmented<string>
            label="Workspace sidebar width"
            value={
              SIDEBAR_PRESETS.find((p) => p.width === sidebarWidth)?.id ??
              "custom"
            }
            onValueChange={(id) => {
              const preset = SIDEBAR_PRESETS.find((p) => p.id === id);
              if (preset) setSidebarWidth(preset.width);
            }}
            options={SIDEBAR_PRESETS.map((p) => ({
              value: p.id,
              label: p.label,
            }))}
          />
        </SettingRow>
      </Section>
      <Section title="Export defaults">
        <SettingRow title="Default format" htmlFor={`${id}-format`}>
          <Select
            id={`${id}-format`}
            className="w-40"
            value={settings.format}
            onChange={(event) =>
              update({ format: event.target.value as ExportFormat })
            }
          >
            {(Object.keys(FORMAT_LABELS) as ExportFormat[]).map((format) => (
              <option key={format} value={format}>
                {FORMAT_LABELS[format]}
              </option>
            ))}
          </Select>
        </SettingRow>
        <SettingRow title="CSV delimiter" htmlFor={`${id}-delimiter`}>
          <Select
            id={`${id}-delimiter`}
            className="w-40"
            value={settings.delimiter}
            onChange={(event) =>
              update({
                delimiter: event.target.value as typeof settings.delimiter,
              })
            }
          >
            <option value=",">Comma ,</option>
            <option value=";">Semicolon ;</option>
            <option value={"\t"}>Tab</option>
            <option value="|">Pipe |</option>
          </Select>
        </SettingRow>
        <SettingRow
          title="Formula protection"
          description="Cells starting with = + - @ are prefixed with ' in CSV, TSV and spreadsheet copies."
          htmlFor={`${id}-formula`}
        >
          <Switch
            id={`${id}-formula`}
            checked={settings.formulaProtection}
            onCheckedChange={(value) => update({ formulaProtection: value })}
          />
        </SettingRow>
        <SettingRow title="Include header row" htmlFor={`${id}-headers`}>
          <Switch
            id={`${id}-headers`}
            checked={settings.includeHeaders}
            onCheckedChange={(value) => update({ includeHeaders: value })}
          />
        </SettingRow>
        <SettingRow
          title="UTF-8 BOM in CSV/TSV"
          description="Helps Excel detect Unicode text."
          htmlFor={`${id}-bom`}
        >
          <Switch
            id={`${id}-bom`}
            checked={settings.bom}
            onCheckedChange={(value) => update({ bom: value })}
          />
        </SettingRow>
      </Section>
      <Section title="Storage">
        <div className="space-y-2 py-3">
          <div className="flex items-center gap-2 text-[13px]">
            <HardDrive className="size-4 text-muted" aria-hidden="true" />
            <span className="font-medium">
              {captures ? plural(captures.length, "saved table") : "Loading…"}
            </span>
            <span className="text-muted">· about {formatBytes(saved)}</span>
          </div>
          {usage && usage.quota > 0 && (
            <>
              <Progress
                value={usage.usage / usage.quota}
                label="Browser storage used by this extension"
              />
              <p className="text-[12px] text-muted">
                {formatBytes(usage.usage)} used of {formatBytes(usage.quota)}{" "}
                available to this extension.
              </p>
            </>
          )}
        </div>
        <SettingRow
          title="Clear saved tables"
          description="Deletes every saved table from this device. This can't be undone."
        >
          <Button
            size="sm"
            variant="danger"
            disabled={!captures?.length}
            onClick={() => setConfirm(true)}
          >
            Clear all…
          </Button>
        </SettingRow>
      </Section>
      <Section title="Support Unmetered Labs">
        <p className="pt-3 text-[12.5px] text-muted">{SUPPORT_TAGLINE}</p>
        <SupportLinks className="pb-1" />
      </Section>
      <Section title="About">
        <div className="space-y-2 py-3 text-[12.5px] text-muted">
          <p className="flex items-center gap-2 text-fg">
            <ShieldCheck className="size-4 text-accent-fg" aria-hidden="true" />
            Everything runs on this device.
          </p>
          <p>
            Unmetered Tables reads a page only when you open it from the
            toolbar. Extracted data stays in this browser; nothing is uploaded,
            tracked or sold. There are no accounts, limits or paid features.
          </p>
          <p className="tabular">Version {version}</p>
        </div>
      </Section>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Clear all saved tables?"
        description={`${plural(captures?.length ?? 0, "saved table")} will be permanently deleted from this device.`}
        confirmLabel="Delete all"
        onConfirm={() => {
          clearCaptures()
            .then(() =>
              toast({ tone: "success", title: "Saved tables cleared" }),
            )
            .catch((error: unknown) =>
              toast({
                tone: "error",
                title: "Couldn't clear saved tables",
                description: errorMessage(error, ""),
              }),
            );
        }}
      />
    </div>
  );
}
