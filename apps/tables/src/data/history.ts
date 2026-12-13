export const HISTORY_LIMIT = 50;

export interface History<T> {
  past: T[];
  present: T;
  future: T[];
  /** Short description of each past step, for accessible announcements. */
  labels: string[];
  futureLabels: string[];
}

export function createHistory<T>(present: T): History<T> {
  return { past: [], present, future: [], labels: [], futureLabels: [] };
}

export function push<T>(
  history: History<T>,
  next: T,
  label: string,
): History<T> {
  if (next === history.present) return history;
  const past = [...history.past, history.present].slice(-HISTORY_LIMIT);
  const labels = [...history.labels, label].slice(-HISTORY_LIMIT);
  return { past, present: next, future: [], labels, futureLabels: [] };
}

export function undo<T>(history: History<T>): History<T> {
  if (!history.past.length) return history;
  return {
    past: history.past.slice(0, -1),
    present: history.past[history.past.length - 1],
    future: [history.present, ...history.future],
    labels: history.labels.slice(0, -1),
    futureLabels: [
      history.labels[history.labels.length - 1],
      ...history.futureLabels,
    ],
  };
}

export function redo<T>(history: History<T>): History<T> {
  if (!history.future.length) return history;
  return {
    past: [...history.past, history.present],
    present: history.future[0],
    future: history.future.slice(1),
    labels: [...history.labels, history.futureLabels[0]],
    futureLabels: history.futureLabels.slice(1),
  };
}
