import { Button, cn, Segmented } from "@unmetered/ui";
import { Download, Palette, Pipette, X } from "lucide-react";
import { useMemo, useState } from "react";
import {
  COLOR_FORMATS,
  contrastRatio,
  describeColor,
  formatColor,
  hueSortKey,
  parseColor,
  toHex,
  type ColorFormat,
  type RGBA,
} from "../../core/color";
import {
  exportAse,
  exportPaletteText,
  PALETTE_FORMATS,
  type PaletteEntry,
} from "../../core/exports";
import { safeFileName } from "../../core/format";
import {
  COLOR_CATEGORIES,
  type ColorCategory,
  type ColorUse,
} from "../../page/scan";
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

const CATEGORY_LABEL: Record<ColorCategory, string> = {
  text: "Text",
  background: "Background",
  border: "Border",
  shadow: "Shadow",
  svg: "SVG",
  gradient: "Gradient",
  outline: "Outline",
};

type Sort = "usage" | "hue";

export function ColorsTab() {
  return (
    <ScanGate>
      <ColorsContent />
    </ScanGate>
  );
}

function ColorsContent() {
  const controller = useController();
  const report = useInspector((s) => s.scan.report)!;
  const format = useInspector((s) => s.settings.colorFormat);
  const picked = useInspector((s) => s.picked);
  const [category, setCategory] = useState<ColorCategory | "all">("all");
  const [sort, setSort] = useState<Sort>("usage");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const counts = useMemo(() => {
    const result: Partial<Record<ColorCategory, number>> = {};
    for (const use of report.colors)
      for (const key of Object.keys(use.categories) as ColorCategory[])
        result[key] = (result[key] ?? 0) + 1;
    return result;
  }, [report]);

  const colors = useMemo(() => {
    const list =
      category === "all"
        ? report.colors
        : report.colors.filter((c) => c.categories[category]);
    return sort === "hue"
      ? [...list].sort((a, b) => hueSortKey(a.color) - hueSortKey(b.color))
      : list;
  }, [report, category, sort]);

  const selected = colors.find((c) => c.key === selectedKey) ?? null;

  const exportPalette = (id: (typeof PALETTE_FORMATS)[number]["id"]) => {
    const entries: PaletteEntry[] = colors.map((c) => ({
      color: c.color,
      count: c.count,
      categories: Object.keys(c.categories),
    }));
    const meta = PALETTE_FORMATS.find((f) => f.id === id)!;
    const base = safeFileName(
      `${report.host || "page"}-colors${category === "all" ? "" : `-${category}`}`,
      "colors",
    );
    if (id === "ase")
      controller.saveFile(exportAse(entries), `${base}.ase`, meta.mime);
    else
      controller.saveFile(
        exportPaletteText(
          entries,
          id,
          format === "rgb" || format === "hsl" || format === "oklch"
            ? format
            : "hex",
          report.url,
        ),
        `${base}${id === "tailwind" ? "-theme" : ""}.${meta.ext}`,
        meta.mime,
      );
  };

  if (report.colors.length === 0)
    return (
      <Empty icon={<Palette />} title="No colors found">
        Nothing visible on this page paints a color. Try scrolling or rescanning
        after the page finishes loading.
      </Empty>
    );

  return (
    <div>
      <div className="sticky top-0 z-10 border-b border-line bg-panel px-4 py-2.5">
        <div className="mb-2 flex flex-wrap gap-1">
          <Chip
            active={category === "all"}
            onClick={() => setCategory("all")}
            count={report.colors.length}
          >
            All
          </Chip>
          {COLOR_CATEGORIES.filter((c) => counts[c]).map((c) => (
            <Chip
              key={c}
              active={category === c}
              onClick={() => setCategory(c)}
              count={counts[c]}
            >
              {CATEGORY_LABEL[c]}
            </Chip>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Segmented<ColorFormat>
            size="sm"
            label="Color format"
            value={format}
            onValueChange={(colorFormat) =>
              controller.updateSettings({ colorFormat })
            }
            options={COLOR_FORMATS.map((f) => ({
              value: f,
              label: f.toUpperCase(),
            }))}
          />
          <Segmented<Sort>
            size="sm"
            label="Sort colors"
            value={sort}
            onValueChange={setSort}
            options={[
              { value: "usage", label: "Usage" },
              { value: "hue", label: "Hue" },
            ]}
          />
          <div className="ml-auto">
            <Menu
              label="Export"
              icon={<Download aria-hidden="true" />}
              items={PALETTE_FORMATS.map((f) => ({
                label: f.label,
                hint: `.${f.ext}`,
                onSelect: () => exportPalette(f.id),
              }))}
            />
          </div>
        </div>
      </div>

      {selected && (
        <ColorDetail use={selected} onClose={() => setSelectedKey(null)} />
      )}

      <div className="grid grid-cols-4 gap-2 px-4 py-3 @[520px]:grid-cols-5 @[640px]:grid-cols-6 @[760px]:grid-cols-7">
        {colors.map((use) => (
          <button
            key={use.key}
            type="button"
            onClick={() =>
              setSelectedKey(use.key === selectedKey ? null : use.key)
            }
            aria-pressed={use.key === selectedKey}
            className={cn(
              "group overflow-hidden rounded-lg border text-left transition-colors",
              use.key === selectedKey
                ? "border-[var(--ring)] ring-1 ring-[var(--ring)]"
                : "border-line hover:border-line-strong",
            )}
            title={`${formatColor(use.color, format)} · ${use.count} uses`}
          >
            <span className="checker block h-12">
              <span
                className="block size-full"
                style={{ background: toHex(use.color) }}
              />
            </span>
            <span className="block bg-surface px-1.5 py-1">
              <span className="code block truncate text-[11px] text-fg">
                {toHex(use.color)}
              </span>
              <span className="block text-[10.5px] text-subtle tabular">
                {use.count}×
              </span>
            </span>
          </button>
        ))}
      </div>

      {category === "all" || category === "gradient" ? <Gradients /> : null}
      {picked.length > 0 && <Picked colors={picked} />}
      <Section title="Eyedropper">
        <p className="mb-2 text-[12px] text-muted">
          Pick any pixel on screen, including images and canvas. The color is
          copied for you.
        </p>
        <Button size="sm" variant="secondary" onClick={controller.pickColor}>
          <Pipette aria-hidden="true" /> Pick a color
        </Button>
      </Section>
    </div>
  );
}

function ColorDetail({ use, onClose }: { use: ColorUse; onClose: () => void }) {
  const white: RGBA = { r: 255, g: 255, b: 255, a: 1 };
  const black: RGBA = { r: 0, g: 0, b: 0, a: 1 };
  const name = describeColor(use.color);
  return (
    <div className="animate-pop mx-4 mt-3 overflow-hidden rounded-[10px] border border-line-strong bg-surface">
      <div className="checker relative h-20">
        <div
          className="absolute inset-0"
          style={{ background: toHex(use.color) }}
        />
        <div className="absolute top-1.5 right-1.5">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close color details"
            className="grid size-6 place-items-center rounded-md bg-black/40 text-white hover:bg-black/60"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
        <span className="absolute bottom-1.5 left-2 rounded bg-black/45 px-1.5 text-[11px] text-white capitalize">
          {name}
        </span>
      </div>
      <div className="p-3">
        {COLOR_FORMATS.map((f) => (
          <FormatRow
            key={f}
            label={f.toUpperCase()}
            value={formatColor(use.color, f)}
          />
        ))}
        <div className="mt-2 flex flex-wrap gap-1">
          {(Object.entries(use.categories) as [ColorCategory, number][]).map(
            ([c, n]) => (
              <span
                key={c}
                className="rounded bg-elevated px-1.5 text-[11px] leading-5 text-muted"
              >
                {CATEGORY_LABEL[c]} <span className="tabular">{n}</span>
              </span>
            ),
          )}
        </div>
        <div className="mt-2 flex items-center gap-3 text-[11.5px] text-muted">
          <span>
            on white{" "}
            <b className="font-semibold text-fg tabular">
              {contrastRatio(use.color, white).toFixed(2)}
            </b>
          </span>
          <span>
            on black{" "}
            <b className="font-semibold text-fg tabular">
              {contrastRatio(use.color, black).toFixed(2)}
            </b>
          </span>
          <span className="ml-auto">
            <LocateButton
              ids={use.ids}
              title={`${toHex(use.color)} instances`}
              label={`Locate ${use.ids.length}`}
            />
          </span>
        </div>
      </div>
    </div>
  );
}

function FormatRow({ label, value }: { label: string; value: string }) {
  const controller = useController();
  return (
    <button
      type="button"
      onClick={() => controller.copy(value, `Copied ${value}`)}
      className="-mx-1.5 flex w-[calc(100%+12px)] items-center gap-3 rounded px-1.5 py-1 text-left hover:bg-hover"
    >
      <span className="w-12 text-[11px] font-medium text-subtle">{label}</span>
      <span className="code flex-1 truncate text-[12px] text-fg">{value}</span>
    </button>
  );
}

function Gradients() {
  const report = useInspector((s) => s.scan.report)!;
  if (report.gradients.length === 0) return null;
  return (
    <Section title={`Gradients (${report.gradients.length})`}>
      <ul className="flex flex-col gap-2">
        {report.gradients.slice(0, 60).map((gradient) => (
          <li
            key={gradient.value}
            className="overflow-hidden rounded-lg border border-line bg-surface"
          >
            <div className="checker h-10">
              <div
                className="size-full"
                style={{ backgroundImage: gradient.value }}
              />
            </div>
            <div className="flex items-center gap-1 px-2 py-1">
              <div className="flex gap-0.5">
                {gradient.colors.slice(0, 8).map((c, i) => (
                  <SwatchChip key={i} color={c} size={12} />
                ))}
              </div>
              <span className="ml-1 text-[11px] text-subtle tabular">
                {gradient.count}×
              </span>
              <span className="ml-auto flex items-center">
                <LocateButton ids={gradient.ids} title="Gradient instances" />
                <CopyButton
                  text={`background-image: ${gradient.value};`}
                  label="CSS"
                  toastLabel="Copied gradient CSS"
                />
              </span>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Picked({ colors }: { colors: string[] }) {
  const controller = useController();
  const format = useInspector((s) => s.settings.colorFormat);
  return (
    <Section
      title="Picked colors"
      action={
        <IconButton
          label="Clear picked colors"
          onClick={() => controller.store.set({ picked: [] })}
        >
          <X aria-hidden="true" />
        </IconButton>
      }
    >
      <div className="flex flex-wrap gap-1.5">
        {colors.map((hex) => {
          const color = parseColor(hex);
          if (!color) return null;
          const value = formatColor(color, format);
          return (
            <button
              key={hex}
              type="button"
              onClick={() => controller.copy(value, `Copied ${value}`)}
              className="flex items-center gap-1.5 rounded-md border border-line bg-surface py-1 pr-2 pl-1 hover:bg-hover"
            >
              <SwatchChip color={color} size={16} />
              <span className="code text-[11.5px] text-fg">{value}</span>
            </button>
          );
        })}
      </div>
    </Section>
  );
}
