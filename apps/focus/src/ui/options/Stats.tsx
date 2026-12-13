import {
  Button,
  ConfirmDialog,
  Segmented,
  SettingRow,
  Switch,
} from "@unmetered/ui";
import { BarChart3, Table2 } from "lucide-react";
import { useState } from "react";
import { formatMinutes } from "../../core/format";
import { series, totals, type DayPoint } from "../../core/stats";
import type { Live } from "../state";
import { Panel, Section, useSend } from "./fields";

export function StatsSection({ live }: { live: Live }) {
  const run = useSend();
  const [range, setRange] = useState<"7" | "30">("7");
  const [table, setTable] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const days = Number(range);
  const points = series(live.stats, live.now, days);
  const sum = totals(live.stats, live.now, days);
  const empty = Object.keys(live.stats.days).length === 0;

  return (
    <Section
      title="Stats"
      description="Counted and kept only on this device. Nothing is sent anywhere."
      actions={
        <Segmented
          size="sm"
          label="Range"
          value={range}
          onValueChange={setRange}
          options={[
            { value: "7", label: "7 days" },
            { value: "30", label: "30 days" },
          ]}
        />
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Tile label="Focus time" value={formatMinutes(sum.focusMinutes)} />
        <Tile
          label="Focus rounds completed"
          value={sum.focusSessions.toLocaleString()}
        />
        <Tile label="Sites blocked" value={sum.blocks.toLocaleString()} />
      </div>

      <div className="rounded-xl border border-line bg-surface">
        <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
          <h3 className="text-[13px] font-medium">Focus minutes per day</h3>
          <Button
            size="sm"
            variant="ghost"
            aria-pressed={table}
            onClick={() => setTable((v) => !v)}
          >
            {table ? (
              <BarChart3 aria-hidden="true" />
            ) : (
              <Table2 aria-hidden="true" />
            )}
            {table ? "Chart" : "Table"}
          </Button>
        </div>
        <div className="px-4 py-4">
          {empty ? (
            <p className="py-8 text-center text-[13px] text-muted">
              No stats yet. Finish a focus round or get blocked to see them
              here.
            </p>
          ) : table ? (
            <DayTable points={points} />
          ) : (
            <BarChart points={points} />
          )}
        </div>
      </div>

      <div className="rounded-xl border border-line bg-surface">
        <h3 className="border-b border-line px-4 py-2.5 text-[13px] font-medium">
          Most blocked sites
        </h3>
        {sum.topSites.length === 0 ? (
          <p className="px-4 py-6 text-center text-[13px] text-muted">
            No blocks in this range.
          </p>
        ) : (
          <ol className="flex flex-col gap-2 px-4 py-3">
            {sum.topSites.map((site) => (
              <li
                key={site.host}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-[12.5px]"
              >
                <span className="truncate font-mono">{site.host}</span>
                <span className="tabular text-muted">
                  {site.count.toLocaleString()}
                </span>
                <span
                  className="col-span-2 h-1.5 overflow-hidden rounded-full bg-elevated"
                  aria-hidden="true"
                >
                  <span
                    className="block h-full rounded-full bg-[var(--chart-bar)]"
                    style={{
                      width: `${(site.count / sum.topSites[0]!.count) * 100}%`,
                    }}
                  />
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>

      <Panel>
        <SettingRow
          title="Keep stats"
          description="Turn off to stop counting. Existing stats stay until you clear them."
          htmlFor="record"
        >
          <Switch
            id="record"
            checked={live.settings.recordStats}
            onCheckedChange={(recordStats) =>
              void run({ type: "updateSettings", patch: { recordStats } })
            }
            disabled={live.lock.locked}
          />
        </SettingRow>
        <SettingRow
          title="Clear all stats"
          description="Deletes every day of focus time and block counts."
        >
          <Button
            size="sm"
            variant="danger"
            disabled={empty}
            onClick={() => setConfirm(true)}
          >
            Clear stats
          </Button>
        </SettingRow>
      </Panel>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Clear all stats?"
        description="Focus time and block counts for every day are deleted from this device. This can't be undone."
        confirmLabel="Clear stats"
        onConfirm={() => void run({ type: "clearStats" }, "Stats cleared")}
      />
    </Section>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface px-4 py-3">
      <p className="text-[12px] text-muted">{label}</p>
      <p className="tabular mt-1 text-[22px] font-semibold tracking-tight">
        {value}
      </p>
    </div>
  );
}

const dayLabel = (d: Date, long = false) =>
  d.toLocaleDateString(
    undefined,
    long
      ? { weekday: "short", month: "short", day: "numeric" }
      : { weekday: "narrow" },
  );

/** Single-series bar chart: one hue, rounded data ends, recessive grid, hover tooltip, table alternative. */
function BarChart({ points }: { points: DayPoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(30, ...points.map((p) => p.focusMinutes));
  const top = Math.ceil(max / 30) * 30;
  const ticks = [0, top / 2, top];
  const height = 160;
  const dense = points.length > 14;
  return (
    <figure
      className="relative"
      aria-label={`Focus minutes per day, last ${points.length} days`}
    >
      <div className="flex gap-2">
        <div
          className="tabular relative w-9 shrink-0 text-right text-[10.5px] text-subtle"
          style={{ height }}
          aria-hidden="true"
        >
          {ticks.map((t) => (
            <span
              key={t}
              className="absolute right-0 -translate-y-1/2"
              style={{ top: height - (t / top) * height }}
            >
              {t}
            </span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          <div
            className="pointer-events-none absolute inset-x-0 top-0"
            style={{ height }}
            aria-hidden="true"
          >
            {ticks.map((t) => (
              <div
                key={t}
                className="absolute inset-x-0 border-t border-line"
                style={{ top: height - (t / top) * height }}
              />
            ))}
          </div>
          {points.every((p) => p.focusMinutes === 0) && (
            <p
              className="absolute inset-x-0 top-0 grid place-items-center text-[12.5px] text-muted"
              style={{ height }}
            >
              No focus time in this period yet.
            </p>
          )}
          <ul
            className="relative flex items-end gap-[2px]"
            style={{ height }}
            role="list"
          >
            {points.map((p, i) => (
              <li
                key={p.key}
                className="group relative flex h-full flex-1 items-end justify-center outline-none"
                tabIndex={0}
                aria-label={`${dayLabel(p.date, true)}: ${formatMinutes(p.focusMinutes)}, ${p.focusSessions} rounds`}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              >
                <span
                  className="block w-full max-w-[28px] rounded-t-[4px] bg-[var(--chart-bar)] transition-opacity group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-[var(--ring)]"
                  style={{
                    height: p.focusMinutes
                      ? Math.max(3, (p.focusMinutes / top) * height)
                      : 0,
                    opacity: hover === null || hover === i ? 1 : 0.55,
                  }}
                />
                {hover === i && (
                  <span
                    role="tooltip"
                    className="pointer-events-none absolute bottom-full z-10 mb-1 rounded-md border border-line-strong bg-surface px-2 py-1 text-[11.5px] whitespace-nowrap text-fg shadow-pop"
                  >
                    <span className="block font-medium">
                      {dayLabel(p.date, true)}
                    </span>
                    <span className="tabular block text-muted">
                      {formatMinutes(p.focusMinutes)} · {p.focusSessions} rounds
                      · {p.blocks} blocks
                    </span>
                  </span>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-1.5 flex gap-[2px]" aria-hidden="true">
            {points.map((p, i) => (
              <span
                key={p.key}
                className="flex-1 text-center text-[10.5px] text-subtle"
              >
                {dense
                  ? i % 5 === 4 || i === points.length - 1
                    ? p.date.getDate()
                    : ""
                  : dayLabel(p.date)}
              </span>
            ))}
          </div>
        </div>
      </div>
    </figure>
  );
}

function DayTable({ points }: { points: DayPoint[] }) {
  return (
    <div className="max-h-[320px] overflow-auto">
      <table className="w-full text-[12.5px]">
        <thead className="sticky top-0 bg-surface text-left text-muted">
          <tr>
            <th className="py-1.5 font-medium">Day</th>
            <th className="py-1.5 text-right font-medium">Focus</th>
            <th className="py-1.5 text-right font-medium">Rounds</th>
            <th className="py-1.5 text-right font-medium">Blocks</th>
          </tr>
        </thead>
        <tbody className="tabular">
          {[...points].reverse().map((p) => (
            <tr key={p.key} className="border-t border-line">
              <td className="py-1.5">{dayLabel(p.date, true)}</td>
              <td className="py-1.5 text-right">
                {formatMinutes(p.focusMinutes)}
              </td>
              <td className="py-1.5 text-right">{p.focusSessions}</td>
              <td className="py-1.5 text-right">{p.blocks}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
