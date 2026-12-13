import { Badge, Segmented } from "@unmetered/ui";
import { Copy, Download, Type } from "lucide-react";
import { useMemo, useState } from "react";
import { contrastRatio, formatColor, toHex, type RGBA } from "../../core/color";
import { exportTypography } from "../../core/exports";
import { convertUnits, roundNumber, safeFileName } from "../../core/format";
import type { TextRole, TextStyle } from "../../core/typography";
import { weightName } from "../../core/values";
import type { Asset } from "../../page/scan";
import { useController, useInspector } from "../context";
import {
  Chip,
  CopyButton,
  Empty,
  IconButton,
  LocateButton,
  Menu,
  Section,
  SwatchChip,
} from "../parts";
import { ScanGate } from "./OverviewTab";

export function TypeTab() {
  return (
    <ScanGate>
      <TypeContent />
    </ScanGate>
  );
}

const SAMPLE: Record<TextRole, string> = {
  Heading: "The quick brown fox",
  Body: "The quick brown fox jumps over the lazy dog.",
  Link: "Read the documentation",
  Button: "Get started",
  Label: "Email address",
  Caption: "Updated 2 hours ago",
  Code: "const value = 42;",
};

function styleCss(style: TextStyle, unit: "px" | "rem", remBase: number) {
  const u = (v: string) => convertUnits(v, unit, remBase);
  return [
    `font-family: ${style.stack};`,
    `font-size: ${u(`${roundNumber(style.size)}px`)};`,
    `font-weight: ${style.weight};`,
    style.lineHeight !== "normal" ? `line-height: ${u(style.lineHeight)};` : "",
    style.letterSpacing !== "normal" && style.letterSpacing !== "0px"
      ? `letter-spacing: ${u(style.letterSpacing)};`
      : "",
    style.italic ? "font-style: italic;" : "",
    style.transform !== "none" ? `text-transform: ${style.transform};` : "",
    `color: ${toHex(style.color)};`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Light or dark backdrop, whichever keeps the sample readable. */
function previewBackdrop(color: RGBA): string {
  const white: RGBA = { r: 255, g: 255, b: 255, a: 1 };
  const dark: RGBA = { r: 16, g: 18, b: 23, a: 1 };
  return contrastRatio(color, white) >= contrastRatio(color, dark)
    ? "#ffffff"
    : "#101217";
}

function TypeContent() {
  const controller = useController();
  const report = useInspector((s) => s.scan.report)!;
  const settings = useInspector((s) => s.settings);
  const [role, setRole] = useState<TextRole | "all">("all");
  const [sample, setSample] = useState<"text" | "pangram">("pangram");

  const roles = useMemo(() => {
    const map = new Map<TextRole, number>();
    for (const s of report.textStyles)
      map.set(s.role, (map.get(s.role) ?? 0) + 1);
    return [...map.entries()];
  }, [report]);
  const styles =
    role === "all"
      ? report.textStyles
      : report.textStyles.filter((s) => s.role === role);
  const fontAssets = report.assets.filter((a) => a.kind === "font");

  if (report.textStyles.length === 0)
    return (
      <Empty icon={<Type />} title="No visible text">
        This page has no visible text to analyse yet.
      </Empty>
    );

  const exportAs = (format: "css" | "json") => {
    const text = exportTypography(
      styles.map((style) => ({ ...style, family: style.stack })),
      format,
      settings.unit,
      settings.remBase,
    );
    controller.saveFile(
      text,
      `${safeFileName(report.host || "page", "page")}-typography.${format}`,
      format === "css" ? "text/css" : "application/json",
    );
  };

  return (
    <div>
      <Section title={`Font families (${report.families.length})`}>
        <ul className="flex flex-col gap-2">
          {report.families.map((family) => (
            <FamilyCard
              key={family.family}
              family={family.family}
              weights={family.weights}
              count={family.count}
              fonts={fontAssets}
            />
          ))}
        </ul>
      </Section>

      <div className="sticky top-0 z-10 flex flex-wrap gap-1 border-b border-line bg-panel px-4 py-2">
        <Chip
          active={role === "all"}
          onClick={() => setRole("all")}
          count={report.textStyles.length}
        >
          All
        </Chip>
        {roles.map(([r, n]) => (
          <Chip
            key={r}
            active={role === r}
            onClick={() => setRole(r)}
            count={n}
          >
            {r}
          </Chip>
        ))}
      </div>

      <div className="flex items-center gap-1.5 px-4 pt-3">
        <h3 className="text-[11px] font-semibold tracking-[0.07em] text-subtle uppercase">
          Text styles ({styles.length})
        </h3>
        <span className="ml-auto" />
        <Segmented
          size="sm"
          label="Preview text"
          value={sample}
          onValueChange={setSample}
          options={[
            { value: "pangram", label: "Sample" },
            { value: "text", label: "Role" },
          ]}
        />
        <Menu
          label="Export"
          icon={<Download aria-hidden="true" />}
          items={[
            {
              label: "CSS classes",
              hint: ".css",
              onSelect: () => exportAs("css"),
            },
            {
              label: "JSON tokens",
              hint: ".json",
              onSelect: () => exportAs("json"),
            },
          ]}
        />
      </div>
      <ul className="flex flex-col gap-2 px-4 py-3">
        {styles.map((style) => (
          <li
            key={style.key}
            className="group rounded-[10px] border border-line bg-surface p-3"
          >
            <p
              className="truncate rounded-md px-2 py-1.5"
              style={{
                background: previewBackdrop(style.color),
                fontFamily: style.stack,
                fontSize: `${Math.min(style.size, 36)}px`,
                fontWeight: style.weight,
                fontStyle: style.italic ? "italic" : undefined,
                letterSpacing: style.letterSpacing,
                textTransform: style.transform as "none",
                color: formatColor(style.color, "rgb"),
                lineHeight: 1.25,
              }}
            >
              {sample === "pangram" ? "Aa Bb Cc 0123" : SAMPLE[style.role]}
            </p>
            <div className="mt-2 flex items-center gap-1.5">
              <Badge>{style.role}</Badge>
              <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted tabular">
                {style.family} ·{" "}
                {convertUnits(
                  `${roundNumber(style.size, 1)}px`,
                  settings.unit,
                  settings.remBase,
                )}{" "}
                · {weightName(style.weight)} ·{" "}
                {style.lineHeight === "normal"
                  ? "normal"
                  : convertUnits(
                      style.lineHeight,
                      settings.unit,
                      settings.remBase,
                    )}
              </span>
              <SwatchChip color={style.color} size={12} />
            </div>
            <div className="mt-1 flex items-center gap-1">
              <span className="text-[11px] text-subtle tabular">
                {style.count}× · {style.tags.join(", ")}
              </span>
              <span className="ml-auto flex items-center">
                <LocateButton
                  ids={style.ids}
                  title={`${style.role} ${roundNumber(style.size, 1)}px`}
                  label="Locate"
                />
                <CopyButton
                  text={styleCss(style, settings.unit, settings.remBase)}
                  label="CSS"
                  toastLabel="Copied text style"
                />
              </span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function FamilyCard({
  family,
  weights,
  count,
  fonts,
}: {
  family: string;
  weights: number[];
  count: number;
  fonts: Asset[];
}) {
  const controller = useController();
  const report = useInspector((s) => s.scan.report)!;
  const faces = report.fonts.filter((f) => f.family === family);
  const loaded = faces.some((f) => f.status === "loaded");
  const files = fonts.filter((a) => a.alt?.startsWith(family));
  return (
    <li className="flex items-center gap-3 rounded-[10px] border border-line bg-surface p-2.5">
      <span
        className="grid size-11 shrink-0 place-items-center rounded-md bg-elevated text-[22px] text-fg"
        style={{ fontFamily: `"${family}"` }}
        aria-hidden="true"
      >
        Aa
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5">
          <span
            className="truncate text-[13px] font-semibold text-fg"
            style={{ fontFamily: `"${family}"` }}
          >
            {family}
          </span>
          {loaded ? (
            <Badge tone="accent">Web font</Badge>
          ) : (
            <Badge>System</Badge>
          )}
        </p>
        <p className="text-[11.5px] text-muted tabular">
          {weights.map((w) => `${w}`).join(" · ")} · {count} text elements
        </p>
      </div>
      <IconButton
        label="Copy font family"
        onClick={() => controller.copy(`"${family}"`, `Copied ${family}`)}
      >
        <Copy aria-hidden="true" />
      </IconButton>
      {files.length > 0 && (
        <IconButton
          label={`Download ${files.length} font file${files.length === 1 ? "" : "s"}`}
          onClick={() => controller.downloadAll(files)}
        >
          <Download aria-hidden="true" />
        </IconButton>
      )}
    </li>
  );
}
