/** "25:00", "1:02:03". */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(h ? 2 : 1, "0");
  return h
    ? `${h}:${mm}:${String(s).padStart(2, "0")}`
    : `${mm}:${String(s).padStart(2, "0")}`;
}

/** Toolbar badge text: whole minutes left, rounded up ("25m", "1m", "2h"). */
export function badgeText(ms: number): string {
  if (ms <= 0) return "";
  const minutes = Math.ceil(ms / 60_000);
  return minutes >= 100 ? `${Math.floor(minutes / 60)}h` : `${minutes}m`;
}

/** "45 min", "2 h 5 min". */
export function formatMinutes(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

/** "14:30" (24-hour local time of a timestamp), with the weekday when not today. */
export function formatTime(at: number, now: number): string {
  const d = new Date(at);
  const time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const today = new Date(now);
  if (d.toDateString() === today.toDateString()) return time;
  return `${d.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
}

/** "18 min left", "2 h 10 min left", "less than a minute left". */
export function formatLeft(ms: number): string {
  if (ms < 60_000) return "less than a minute left";
  return `${formatMinutes(Math.ceil(ms / 60_000))} left`;
}
