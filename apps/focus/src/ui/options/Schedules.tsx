import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  Segmented,
  Switch,
} from "@unmetered/ui";
import { CalendarClock, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import {
  formatClock,
  isActive,
  parseClock,
  DAY_NAMES,
  describeDays,
} from "../../core/schedule";
import { MAX_SCHEDULES, newId, type Schedule } from "../../core/settings";
import type { Live } from "../state";
import { Section, useSend } from "./fields";

const ORDER = [1, 2, 3, 4, 5, 6, 0];

export function Schedules({ live }: { live: Live }) {
  const run = useSend();
  const schedules = live.settings.schedules;
  const locked = live.lock.locked;
  const save = (next: Schedule[]) =>
    run({ type: "updateSettings", patch: { schedules: next } });
  const update = (id: string, patch: Partial<Schedule>) =>
    save(schedules.map((s) => (s.id === id ? { ...s, ...patch } : s)));

  return (
    <Section
      title="Schedules"
      description="Block automatically at set times. A schedule that ends before it starts (22:00 to 02:00) runs past midnight; the same start and end time blocks the whole day."
      actions={
        <Button
          variant="primary"
          size="sm"
          disabled={locked || schedules.length >= MAX_SCHEDULES}
          onClick={() =>
            void save([
              ...schedules,
              {
                id: newId("s"),
                name: schedules.length
                  ? `Schedule ${schedules.length + 1}`
                  : "Work hours",
                enabled: true,
                days: [1, 2, 3, 4, 5],
                start: 9 * 60,
                end: 17 * 60,
                list: "block",
              },
            ])
          }
        >
          <Plus aria-hidden="true" />
          Add schedule
        </Button>
      }
    >
      {schedules.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line-strong">
          <EmptyState icon={<CalendarClock />} title="No schedules yet">
            Add one to block your list during work hours, or to allow only work
            sites in the morning.
          </EmptyState>
        </div>
      ) : (
        <fieldset disabled={locked} className="contents">
          <ul className="flex flex-col gap-3" aria-label="Schedules">
            {schedules.map((schedule) => (
              <ScheduleCard
                key={schedule.id}
                schedule={schedule}
                active={isActive(schedule, live.now)}
                disabled={locked}
                onChange={(patch) => void update(schedule.id, patch)}
                onDelete={() =>
                  void save(schedules.filter((s) => s.id !== schedule.id))
                }
              />
            ))}
          </ul>
        </fieldset>
      )}
    </Section>
  );
}

function ScheduleCard({
  schedule,
  active,
  disabled,
  onChange,
  onDelete,
}: {
  schedule: Schedule;
  active: boolean;
  disabled: boolean;
  onChange: (patch: Partial<Schedule>) => void;
  onDelete: () => void;
}) {
  const [name, setName] = useState(schedule.name);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => setName(schedule.name), [schedule.name]);
  const headingId = `schedule-${schedule.id}`;
  return (
    <li
      className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4"
      aria-labelledby={headingId}
      data-testid="schedule"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={headingId}
          aria-label="Schedule name"
          value={name}
          maxLength={60}
          disabled={disabled}
          className="h-8 max-w-[260px] flex-1 font-medium"
          onChange={(e) => setName(e.target.value)}
          onBlur={() =>
            name.trim() && name !== schedule.name && onChange({ name })
          }
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
        {active && schedule.enabled && <Badge tone="accent">Active now</Badge>}
        <span className="ml-auto flex items-center gap-2 text-[12.5px] text-muted">
          <label htmlFor={`${headingId}-on`}>
            {schedule.enabled ? "On" : "Off"}
          </label>
          <Switch
            id={`${headingId}-on`}
            checked={schedule.enabled}
            disabled={disabled}
            onCheckedChange={(enabled) => onChange({ enabled })}
          />
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Delete ${schedule.name}`}
            disabled={disabled}
            onClick={() => setConfirm(true)}
          >
            <Trash2 />
          </Button>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div role="group" aria-label="Days" className="flex gap-1">
          {ORDER.map((day) => {
            const on = schedule.days.includes(day);
            return (
              <button
                key={day}
                type="button"
                aria-pressed={on}
                aria-label={DAY_NAMES[day]}
                disabled={disabled}
                onClick={() =>
                  onChange({
                    days: on
                      ? schedule.days.filter((d) => d !== day)
                      : [...schedule.days, day],
                  })
                }
                className={
                  "grid h-8 w-9 place-items-center rounded-md border text-[12px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] disabled:opacity-50 " +
                  (on
                    ? "border-transparent bg-[var(--accent)] text-[var(--on-accent)]"
                    : "border-line-strong bg-surface text-muted hover:bg-hover")
                }
              >
                {DAY_NAMES[day]!.slice(0, 2)}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2 text-[12.5px] text-muted">
          <TimeInput
            label="Start time"
            value={schedule.start}
            disabled={disabled}
            onChange={(start) => onChange({ start })}
          />
          <span>to</span>
          <TimeInput
            label="End time"
            value={schedule.end}
            disabled={disabled}
            onChange={(end) => onChange({ end })}
          />
        </div>
        <Segmented
          size="sm"
          label="List this schedule uses"
          value={schedule.list}
          onValueChange={(list) => onChange({ list })}
          options={[
            { value: "block", label: "Block list" },
            { value: "allow", label: "Allow list only" },
          ]}
        />
      </div>
      <DayTimeline
        start={schedule.start}
        end={schedule.end}
        on={schedule.enabled && schedule.days.length > 0}
        allow={schedule.list === "allow"}
      />
      <p className="text-[12px] text-subtle">
        {describeDays(schedule.days)} · {formatClock(schedule.start)}–
        {formatClock(schedule.end)}
        {schedule.end < schedule.start
          ? " (next day)"
          : schedule.end === schedule.start
            ? " (all day)"
            : ""}
        {schedule.days.length === 0 && " · pick at least one day"}
      </p>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Delete “${schedule.name}”?`}
        description="The schedule stops blocking right away."
        confirmLabel="Delete"
        onConfirm={onDelete}
      />
    </li>
  );
}

function TimeInput({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  disabled: boolean;
  onChange: (v: number) => void;
}) {
  const [text, setText] = useState(formatClock(value));
  useEffect(() => setText(formatClock(value)), [value]);
  return (
    <Input
      type="time"
      aria-label={label}
      value={text}
      disabled={disabled}
      className="h-8 w-[112px] tabular"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const minutes = parseClock(text);
        if (minutes === null) setText(formatClock(value));
        else if (minutes !== value) onChange(minutes);
      }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

/** A 24-hour bar showing when the schedule is active each selected day. */
function DayTimeline({
  start,
  end,
  on,
  allow,
}: {
  start: number;
  end: number;
  on: boolean;
  allow: boolean;
}) {
  const day = 24 * 60;
  const spans: [number, number][] =
    start === end
      ? [[0, day]]
      : start < end
        ? [[start, end]]
        : [
            [start, day],
            [0, end],
          ];
  const color = !on
    ? "var(--border-strong)"
    : allow
      ? "var(--break)"
      : "var(--accent)";
  return (
    <div aria-hidden="true" className="flex flex-col gap-1">
      <div className="relative h-2.5 overflow-hidden rounded-full bg-elevated">
        {[6, 12, 18].map((h) => (
          <span
            key={h}
            className="absolute top-0 h-full w-px bg-[var(--border)]"
            style={{ left: `${(h / 24) * 100}%` }}
          />
        ))}
        {spans.map(([a, b]) => (
          <span
            key={a}
            className="absolute top-0 h-full rounded-full"
            style={{
              left: `${(a / day) * 100}%`,
              width: `${((b - a) / day) * 100}%`,
              background: color,
            }}
          />
        ))}
      </div>
      <div className="tabular flex justify-between text-[10px] text-subtle">
        <span>00</span>
        <span>06</span>
        <span>12</span>
        <span>18</span>
        <span>24</span>
      </div>
    </div>
  );
}
