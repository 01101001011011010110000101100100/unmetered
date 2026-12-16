import { Button, Kbd, Progress, SupportPrompt } from "@unmetered/ui";
import {
  AlertTriangle,
  ArrowRight,
  Contrast,
  Image,
  Palette,
  RefreshCw,
  Type,
} from "lucide-react";
import type { ReactNode } from "react";
import { toHex } from "../../core/color";
import { plural } from "../../core/format";
import type { Tab } from "../../page/store";
import { useController, useInspector } from "../context";
import { Empty, Section, SwatchChip } from "../parts";

export function ScanGate({ children }: { children: ReactNode }) {
  const controller = useController();
  const scan = useInspector((s) => s.scan);
  if (scan.status === "error")
    return (
      <Empty
        icon={<AlertTriangle />}
        title="The page could not be scanned"
        action={
          <Button size="sm" onClick={controller.scan}>
            <RefreshCw aria-hidden="true" /> Try again
          </Button>
        }
      >
        {scan.error}
      </Empty>
    );
  if (!scan.report)
    return (
      <div className="px-4 py-8" role="status">
        <p className="mb-2 text-[12.5px] text-muted">
          Reading colors, fonts and assets on this page…
        </p>
        <Progress value={scan.progress} label="Scanning page" />
      </div>
    );
  return <>{children}</>;
}

function Stat({
  icon,
  label,
  value,
  tab,
  tone,
}: {
  icon: ReactNode;
  label: string;
  value: number;
  tab: Tab;
  tone?: "danger";
}) {
  const controller = useController();
  return (
    <button
      type="button"
      onClick={() => controller.setTab(tab)}
      className="group flex flex-col gap-1 rounded-[10px] border border-line bg-surface p-3 text-left transition-colors hover:border-line-strong hover:bg-hover"
    >
      <span className="flex items-center gap-1.5 text-[11.5px] text-muted [&_svg]:size-3.5">
        {icon}
        {label}
        <ArrowRight
          className="ml-auto opacity-0 transition-opacity group-hover:opacity-100"
          aria-hidden="true"
        />
      </span>
      <span
        className={`text-[20px] leading-tight font-semibold tabular ${tone === "danger" && value > 0 ? "text-danger" : "text-fg"}`}
      >
        {value.toLocaleString("en-US")}
      </span>
    </button>
  );
}

export function OverviewTab() {
  const controller = useController();
  const scan = useInspector((s) => s.scan);
  const report = scan.report;
  return (
    <div>
      <SupportPrompt product="Unmetered Inspect" className="mx-3 mt-3" />
      <Section
        title="This page"
        action={
          <Button
            size="xs"
            variant="ghost"
            onClick={controller.scan}
            disabled={scan.status === "running"}
          >
            <RefreshCw aria-hidden="true" /> Rescan
          </Button>
        }
      >
        {scan.status === "running" && (
          <Progress
            value={scan.progress}
            label="Scanning page"
            className="mb-3"
          />
        )}
        <ScanGate>
          {report && (
            <>
              <p
                className="mb-3 truncate text-[13px] font-medium text-fg"
                title={report.title}
              >
                {report.title || report.host}
              </p>
              <div className="grid grid-cols-2 gap-2 @[600px]:grid-cols-4">
                <Stat
                  icon={<Palette />}
                  label="Colors"
                  value={report.colors.length}
                  tab="colors"
                />
                <Stat
                  icon={<Type />}
                  label="Text styles"
                  value={report.textStyles.length}
                  tab="type"
                />
                <Stat
                  icon={<Image />}
                  label="Assets"
                  value={report.assets.length}
                  tab="assets"
                />
                <Stat
                  icon={<Contrast />}
                  label="Contrast issues"
                  value={
                    report.contrast.filter((c) => c.level === "Fail").length
                  }
                  tab="contrast"
                  tone="danger"
                />
              </div>
              <p className="mt-2 text-[11.5px] text-subtle">
                {plural(report.elements, "visible element")} read in{" "}
                {report.durationMs} ms
                {report.truncated && " · large page, first 25,000 elements"}
              </p>
            </>
          )}
        </ScanGate>
      </Section>

      {report && report.colors.length > 0 && (
        <Section
          title="Palette"
          action={
            <Button
              size="xs"
              variant="ghost"
              onClick={() => controller.setTab("colors")}
            >
              All colors <ArrowRight aria-hidden="true" />
            </Button>
          }
        >
          <div className="flex h-10 overflow-hidden rounded-lg border border-line">
            {report.colors.slice(0, 14).map((use) => (
              <button
                key={use.key}
                type="button"
                className="checker min-w-0 flex-1"
                title={`${toHex(use.color)} · used ${use.count}×`}
                onClick={() =>
                  controller.copy(
                    toHex(use.color),
                    `Copied ${toHex(use.color)}`,
                  )
                }
              >
                <span
                  className="block size-full"
                  style={{ background: toHex(use.color) }}
                />
              </button>
            ))}
          </div>
        </Section>
      )}

      {report && report.families.length > 0 && (
        <Section title="Fonts">
          <ul className="flex flex-col gap-1.5">
            {report.families.slice(0, 5).map((family) => (
              <li key={family.family} className="flex items-baseline gap-3">
                <span
                  className="w-9 shrink-0 text-[20px] leading-none text-fg"
                  style={{ fontFamily: `"${family.family}"` }}
                  aria-hidden="true"
                >
                  Aa
                </span>
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-fg">
                  {family.family}
                </span>
                <span className="shrink-0 text-[11.5px] text-subtle">
                  {family.weights.join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {report && report.colors.length > 0 && (
        <Section title="Most used colors">
          <ul className="grid grid-cols-2 gap-x-3 gap-y-1 @[600px]:grid-cols-3">
            {report.colors.slice(0, 8).map((use) => (
              <li key={use.key} className="flex items-center gap-2 text-[12px]">
                <SwatchChip color={use.color} size={14} />
                <span className="code text-fg">{toHex(use.color)}</span>
                <span className="ml-auto text-subtle tabular">
                  {use.count}×
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="How to use">
        <ul className="flex flex-col gap-2 text-[12.5px] text-muted">
          <li className="flex gap-2">
            <span className="w-28 shrink-0 text-fg">Inspect</span> Hover an
            element, click to see its styles.
          </li>
          <li className="flex gap-2">
            <span className="w-28 shrink-0 text-fg">
              <Kbd>Alt</Kbd> + hover
            </span>
            Distance from the selected element.
          </li>
          <li className="flex gap-2">
            <span className="w-28 shrink-0 text-fg">
              <Kbd>↑</Kbd> <Kbd>↓</Kbd> <Kbd>←</Kbd> <Kbd>→</Kbd>
            </span>
            Parent, child and siblings while inspecting.
          </li>
          <li className="flex gap-2">
            <span className="w-28 shrink-0 text-fg">
              <Kbd>Esc</Kbd>
            </span>
            Stop inspecting so the page works normally.
          </li>
          <li className="flex gap-2">
            <span className="w-28 shrink-0 text-fg">
              <Kbd>Alt</Kbd>+<Kbd>Shift</Kbd>+<Kbd>C</Kbd>
            </span>
            Open or close the inspector.
          </li>
        </ul>
      </Section>
    </div>
  );
}
