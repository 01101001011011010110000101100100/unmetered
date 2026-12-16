import {
  Input,
  Segmented,
  SettingRow,
  SUPPORT_TAGLINE,
  SupportLinks,
  Switch,
} from "@unmetered/ui";
import { ShieldCheck } from "lucide-react";
import { COLOR_FORMATS, type ColorFormat } from "../../core/color";
import type { CodeFormat } from "../../core/css-gen";
import type { Unit } from "../../core/format";
import {
  PANEL_WIDTH,
  type PanelSide,
  type ThemeSetting,
} from "../../core/settings";
import { useController, useInspector } from "../context";
import { Section } from "../parts";

const WIDTH_PRESETS = [
  { id: "compact", label: "Compact", width: 380 },
  { id: "default", label: "Default", width: PANEL_WIDTH.default },
  { id: "wide", label: "Wide", width: 600 },
];

export function SettingsTab() {
  const controller = useController();
  const settings = useInspector((s) => s.settings);
  const update = controller.updateSettings;
  return (
    <div>
      <Section title="Appearance">
        <SettingRow title="Theme">
          <Segmented<ThemeSetting>
            size="sm"
            label="Theme"
            value={settings.theme}
            onValueChange={(theme) => update({ theme })}
            options={[
              { value: "system", label: "System" },
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
            ]}
          />
        </SettingRow>
        <SettingRow title="Panel side">
          <Segmented<PanelSide>
            size="sm"
            label="Panel side"
            value={settings.side}
            onValueChange={(side) => update({ side })}
            options={[
              { value: "left", label: "Left" },
              { value: "right", label: "Right" },
            ]}
          />
        </SettingRow>
        <SettingRow
          title="Panel width"
          description="Or drag the panel's inner edge."
        >
          <Segmented<string>
            size="sm"
            label="Panel width"
            value={
              WIDTH_PRESETS.find((p) => p.width === settings.width)?.id ??
              "custom"
            }
            onValueChange={(id) => {
              const preset = WIDTH_PRESETS.find((p) => p.id === id);
              if (preset) update({ width: preset.width });
            }}
            options={WIDTH_PRESETS.map((p) => ({
              value: p.id,
              label: p.label,
            }))}
          />
        </SettingRow>
        <SettingRow
          title="Box model on hover"
          description="Shade margin, border and padding."
          htmlFor="um-boxmodel"
        >
          <Switch
            id="um-boxmodel"
            checked={settings.boxModel}
            onCheckedChange={(boxModel) => update({ boxModel })}
          />
        </SettingRow>
      </Section>
      <Section title="Values">
        <SettingRow title="Color format">
          <Segmented<ColorFormat>
            size="sm"
            label="Color format"
            value={settings.colorFormat}
            onValueChange={(colorFormat) => update({ colorFormat })}
            options={COLOR_FORMATS.map((f) => ({
              value: f,
              label: f.toUpperCase(),
            }))}
          />
        </SettingRow>
        <SettingRow title="Units">
          <Segmented<Unit>
            size="sm"
            label="Units"
            value={settings.unit}
            onValueChange={(unit) => update({ unit })}
            options={[
              { value: "px", label: "px" },
              { value: "rem", label: "rem" },
            ]}
          />
        </SettingRow>
        {settings.unit === "rem" && (
          <SettingRow
            title="Root font size"
            description="Pixels per rem."
            htmlFor="um-rembase"
          >
            <Input
              id="um-rembase"
              type="number"
              min={4}
              max={64}
              value={settings.remBase}
              onChange={(e) => {
                const value = Number(e.target.value);
                if (value >= 4 && value <= 64) update({ remBase: value });
              }}
              className="h-7 w-20 text-right tabular"
            />
          </SettingRow>
        )}
        <SettingRow title="Code format">
          <Segmented<CodeFormat>
            size="sm"
            label="Code format"
            value={settings.codeFormat}
            onValueChange={(codeFormat) => update({ codeFormat })}
            options={[
              { value: "css", label: "CSS" },
              { value: "tailwind", label: "Tailwind" },
              { value: "react", label: "React" },
            ]}
          />
        </SettingRow>
      </Section>
      <Section title="Support Unmetered Labs">
        <p className="text-[12.5px] text-muted">{SUPPORT_TAGLINE}</p>
        <SupportLinks className="mt-1" />
      </Section>
      <Section title="Privacy">
        <div className="flex gap-2.5 text-[12.5px] text-muted">
          <ShieldCheck
            className="mt-0.5 size-4 shrink-0 text-accent-fg"
            aria-hidden="true"
          />
          <p>
            Unmetered Inspect reads this page only after you click its button,
            keeps results in this tab's memory and sends nothing anywhere. No
            account, no tracking, no paid tiers. Settings are stored in this
            browser.
          </p>
        </div>
      </Section>
    </div>
  );
}
