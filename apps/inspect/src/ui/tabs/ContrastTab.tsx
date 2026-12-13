import { Segmented } from "@unmetered/ui";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { useMemo, useState } from "react";
import {
  contrastRatio,
  formatColor,
  parseColor,
  toHex,
  type RGBA,
} from "../../core/color";
import type { ContrastItem } from "../../page/scan";
import { useController, useInspector } from "../context";
import { Empty, LocateButton, Section } from "../parts";
import { ContrastSummary } from "./ElementTab";
import { ScanGate } from "./OverviewTab";

type Filter = "fail" | "aa" | "all";

export function ContrastTab() {
  return (
    <div>
      <ScanGate>
        <ContrastIssues />
      </ScanGate>
      <Checker />
    </div>
  );
}

interface Group {
  key: string;
  fg: RGBA;
  bg: RGBA;
  ratio: number;
  large: boolean;
  level: ContrastItem["level"];
  bgImage: boolean;
  ids: number[];
  sample: string;
  size: number;
  weight: number;
}

function ContrastIssues() {
  const report = useInspector((s) => s.scan.report)!;
  const [filter, setFilter] = useState<Filter>("fail");

  // Same colors at the same size class are one issue with many instances.
  const groups = useMemo(() => {
    const map = new Map<string, Group>();
    for (const item of report.contrast) {
      const key = `${toHex(item.fg)}|${toHex(item.bg)}|${item.large}|${item.bgImage}`;
      const group = map.get(key);
      if (group) {
        if (group.ids.length < 300) group.ids.push(item.id);
      } else
        map.set(key, {
          key,
          fg: item.fg,
          bg: item.bg,
          ratio: item.ratio,
          large: item.large,
          level: item.level,
          bgImage: item.bgImage,
          ids: [item.id],
          sample: item.text,
          size: item.size,
          weight: item.weight,
        });
    }
    return [...map.values()].sort((a, b) => a.ratio - b.ratio);
  }, [report]);

  const failing = groups.filter((g) => g.level === "Fail");
  const aaOnly = groups.filter((g) => g.level === "AA");
  const shown = filter === "fail" ? failing : filter === "aa" ? aaOnly : groups;
  const failingElements = failing.reduce((sum, g) => sum + g.ids.length, 0);

  if (report.contrast.length === 0)
    return (
      <Empty icon={<CheckCircle2 />} title="No text to check">
        No visible text was found on this page.
      </Empty>
    );

  return (
    <>
      <div className="border-b border-line px-4 py-3">
        <div className="grid grid-cols-3 gap-2">
          <Count
            label="Fail"
            value={failing.length}
            tone="danger"
            detail={`${failingElements} elements`}
          />
          <Count label="AA only" value={aaOnly.length} />
          <Count
            label="AAA"
            value={groups.filter((g) => g.level === "AAA").length}
            tone="accent"
          />
        </div>
        <div className="mt-3 flex items-center gap-2">
          <Segmented<Filter>
            size="sm"
            label="Show"
            value={filter}
            onValueChange={setFilter}
            options={[
              { value: "fail", label: "Failing" },
              { value: "aa", label: "AA only" },
              { value: "all", label: "All" },
            ]}
          />
          <span className="ml-auto text-[11px] text-subtle">
            WCAG 2.2 · {groups.length} color pairs
          </span>
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="flex items-center justify-center gap-2 px-4 py-6 text-[12.5px] text-muted">
          <CheckCircle2 className="size-4 text-accent-fg" aria-hidden="true" />
          {filter === "fail"
            ? "No failing text found. Nice."
            : "Nothing in this group."}
        </p>
      ) : (
        <ul className="flex flex-col gap-2 px-4 py-3">
          {shown.slice(0, 200).map((group) => (
            <IssueRow key={group.key} group={group} />
          ))}
        </ul>
      )}
    </>
  );
}

function Count({
  label,
  value,
  tone,
  detail,
}: {
  label: string;
  value: number;
  tone?: "danger" | "accent";
  detail?: string;
}) {
  return (
    <div className="rounded-[10px] border border-line bg-surface px-3 py-2">
      <p className="text-[11px] text-muted">{label}</p>
      <p
        className={`text-[18px] leading-tight font-semibold tabular ${tone === "danger" && value > 0 ? "text-danger" : tone === "accent" ? "text-accent-fg" : "text-fg"}`}
      >
        {value}
      </p>
      {detail && <p className="text-[10.5px] text-subtle">{detail}</p>}
    </div>
  );
}

function IssueRow({ group }: { group: Group }) {
  const format = useInspector((s) => s.settings.colorFormat);
  const tone =
    group.level === "Fail"
      ? "bg-danger-soft text-danger"
      : "bg-accent-soft text-accent-fg";
  return (
    <li className="overflow-hidden rounded-[10px] border border-line bg-surface">
      <div
        className="truncate px-3 py-2.5 text-[14px]"
        style={{
          background: formatColor(group.bg, "rgb"),
          color: formatColor(group.fg, "rgb"),
          fontWeight: group.weight,
        }}
      >
        {group.sample || "Sample text"}
      </div>
      <div className="flex items-center gap-2 px-3 py-1.5">
        <span
          className={`rounded px-1.5 text-[11px] leading-5 font-semibold tabular ${tone}`}
        >
          {group.ratio.toFixed(2)}:1
        </span>
        <span className="min-w-0 flex-1 truncate text-[11px] text-muted">
          <span className="code">{formatColor(group.fg, format)}</span> on{" "}
          <span className="code">{formatColor(group.bg, format)}</span>
          {group.large && " · large"}
        </span>
        {group.bgImage && (
          <span title="Background image behind text; verify visually">
            <AlertTriangle
              className="size-3.5 text-warning"
              aria-label="Background image: verify visually"
            />
          </span>
        )}
        <span className="shrink-0 text-[11px] text-subtle tabular">
          {group.ids.length}×
        </span>
        <LocateButton
          ids={group.ids}
          title={`Contrast ${group.ratio.toFixed(2)}:1`}
        />
      </div>
    </li>
  );
}

function ColorInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const parsed = parseColor(value);
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="text-[11.5px] text-muted">{label}</span>
      <span className="flex items-center gap-1.5 rounded-md border border-control bg-surface px-1.5 focus-within:outline-2 focus-within:outline-[var(--ring)]">
        <input
          type="color"
          value={parsed ? toHex({ ...parsed, a: 1 }) : "#000000"}
          onChange={(e) => onChange(e.target.value)}
          aria-label={`${label} picker`}
          className="size-5 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
        />
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
          aria-invalid={!parsed}
          className="code h-7 min-w-0 flex-1 bg-transparent text-[12px] text-fg outline-none"
        />
      </span>
    </label>
  );
}

function Checker() {
  const controller = useController();
  const selection = useInspector((s) => s.selection);
  const [fg, setFg] = useState(() =>
    selection?.contrast ? toHex(selection.contrast.fg) : "#6b7280",
  );
  const [bg, setBg] = useState(() =>
    selection?.contrast ? toHex(selection.contrast.bg) : "#ffffff",
  );
  const fgColor = parseColor(fg);
  const bgColor = parseColor(bg);
  return (
    <Section
      title="Contrast checker"
      action={
        <button
          type="button"
          className="text-[11.5px] text-accent-fg hover:underline"
          onClick={() => {
            setFg(bg);
            setBg(fg);
          }}
        >
          Swap
        </button>
      }
    >
      <div className="mb-3 flex gap-2">
        <ColorInput label="Text" value={fg} onChange={setFg} />
        <ColorInput label="Background" value={bg} onChange={setBg} />
      </div>
      {fgColor && bgColor ? (
        <ContrastSummary
          fg={fgColor}
          bg={bgColor}
          ratio={contrastRatio(fgColor, bgColor)}
          large={false}
        />
      ) : (
        <p className="text-[12px] text-danger">
          Enter colors as HEX, rgb(), hsl() or oklch().
        </p>
      )}
      {selection?.contrast && (
        <button
          type="button"
          className="mt-2 text-[11.5px] text-accent-fg hover:underline"
          onClick={() => {
            setFg(toHex(selection.contrast!.fg));
            setBg(toHex(selection.contrast!.bg));
            controller.toast("Loaded the selected element's colors", "info");
          }}
        >
          Use selected element's colors
        </button>
      )}
    </Section>
  );
}
