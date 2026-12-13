import { COLOR_FORMATS, type ColorFormat } from "./color";
import type { CodeFormat } from "./css-gen";
import type { Unit } from "./format";

export type ThemeSetting = "system" | "light" | "dark";
export type PanelSide = "right" | "left";

export interface Settings {
  theme: ThemeSetting;
  colorFormat: ColorFormat;
  unit: Unit;
  remBase: number;
  side: PanelSide;
  codeFormat: CodeFormat;
  /** Show margin/padding shading while hovering. */
  boxModel: boolean;
  /** Panel width in CSS px (clamped to the viewport when shown). */
  width: number;
}

export const PANEL_WIDTH = { min: 360, max: 800, default: 460 } as const;

export function clampWidth(value: number): number {
  if (!Number.isFinite(value)) return PANEL_WIDTH.default;
  return Math.round(
    Math.min(PANEL_WIDTH.max, Math.max(PANEL_WIDTH.min, value)),
  );
}

export const SETTINGS_KEY = "inspect-settings";

export const DEFAULT_SETTINGS: Settings = {
  theme: "system",
  colorFormat: "hex",
  unit: "px",
  remBase: 16,
  side: "right",
  codeFormat: "css",
  boxModel: true,
  width: PANEL_WIDTH.default,
};

const pick = <T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T =>
  typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;

/** Validates stored settings; unknown or malformed fields fall back to defaults. */
export function parseSettings(raw: unknown): Settings {
  const value =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const remBase =
    typeof value.remBase === "number" &&
    value.remBase >= 4 &&
    value.remBase <= 64
      ? value.remBase
      : 16;
  return {
    theme: pick(
      value.theme,
      ["system", "light", "dark"],
      DEFAULT_SETTINGS.theme,
    ),
    colorFormat: pick(
      value.colorFormat,
      COLOR_FORMATS,
      DEFAULT_SETTINGS.colorFormat,
    ),
    unit: pick(value.unit, ["px", "rem"], DEFAULT_SETTINGS.unit),
    remBase,
    side: pick(value.side, ["right", "left"], DEFAULT_SETTINGS.side),
    codeFormat: pick(
      value.codeFormat,
      ["css", "tailwind", "react"],
      DEFAULT_SETTINGS.codeFormat,
    ),
    boxModel:
      typeof value.boxModel === "boolean"
        ? value.boxModel
        : DEFAULT_SETTINGS.boxModel,
    width:
      typeof value.width === "number"
        ? clampWidth(value.width)
        : DEFAULT_SETTINGS.width,
  };
}
