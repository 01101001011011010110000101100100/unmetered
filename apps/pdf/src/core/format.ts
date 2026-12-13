export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

/** Honest size comparison for the compress result. */
export function describeSaving(
  before: number,
  after: number,
): {
  smaller: boolean;
  percent: number;
  text: string;
} {
  if (before <= 0) return { smaller: false, percent: 0, text: "—" };
  const percent = Math.round(((before - after) / before) * 100);
  if (after < before && percent >= 1)
    return {
      smaller: true,
      percent,
      text: `${formatBytes(before)} → ${formatBytes(after)} (${percent}% smaller)`,
    };
  if (after < before)
    return {
      smaller: true,
      percent: 0,
      text: `${formatBytes(before)} → ${formatBytes(after)} (less than 1% smaller)`,
    };
  return {
    smaller: false,
    percent,
    text: `${formatBytes(before)} → ${formatBytes(after)} (not smaller)`,
  };
}

export function plural(count: number, word: string, many = `${word}s`) {
  return `${count.toLocaleString("en-US")} ${count === 1 ? word : many}`;
}
