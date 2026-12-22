/** Times and dates as the desktop apps show them. */

const day = new Intl.DateTimeFormat("en", {
  weekday: "long",
  day: "numeric",
  month: "long",
});
const dayAndYear = new Intl.DateTimeFormat("en", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

/** "Today", "Yesterday" or a date. */
export const dayName = (ms: number, now = new Date()) => {
  const date = new Date(ms);
  const daysAgo = (days: number) =>
    new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - days,
    ).toDateString() === date.toDateString();
  if (daysAgo(0)) return "Today";
  if (daysAgo(1)) return "Yesterday";
  const format = date.getFullYear() === now.getFullYear() ? day : dayAndYear;
  return format.format(date);
};

/** In the way Windows is set to show times. */
export const timeOfDay = (ms: number) =>
  new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** 1:05 or 1:02:05. */
export const clock = (ms: number) => {
  const seconds = Math.floor(ms / 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(seconds / 3600);
  const m = Math.floor(seconds / 60) % 60;
  return `${h ? `${h}:${two(m)}` : m}:${two(seconds % 60)}`;
};
