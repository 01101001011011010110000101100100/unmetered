/**
 * The organize workspace model: an ordered list of page slots, each pointing
 * at a page of an open document. Pure and immutable so undo is trivial.
 */
export interface PageSlot {
  /** Unique per slot (a duplicate gets a new key). */
  key: string;
  docId: string;
  /** 0-based page index in the source document. */
  index: number;
  /** Extra rotation added by the user, in degrees clockwise. */
  rotate: 0 | 90 | 180 | 270;
}

let counter = 0;
export function slotKey(): string {
  counter = (counter + 1) % Number.MAX_SAFE_INTEGER;
  return `s${Date.now().toString(36)}${counter.toString(36)}`;
}

export function slotsFor(docId: string, pageCount: number): PageSlot[] {
  return Array.from({ length: pageCount }, (_, index) => ({
    key: slotKey(),
    docId,
    index,
    rotate: 0,
  }));
}

export function rotateSlots(
  slots: PageSlot[],
  keys: ReadonlySet<string>,
  delta: 90 | -90 | 180,
): PageSlot[] {
  return slots.map((slot) =>
    keys.has(slot.key)
      ? {
          ...slot,
          rotate: ((((slot.rotate + delta) % 360) + 360) % 360) as
            | 0
            | 90
            | 180
            | 270,
        }
      : slot,
  );
}

export function deleteSlots(slots: PageSlot[], keys: ReadonlySet<string>) {
  return slots.filter((slot) => !keys.has(slot.key));
}

export function duplicateSlots(slots: PageSlot[], keys: ReadonlySet<string>) {
  const out: PageSlot[] = [];
  for (const slot of slots) {
    out.push(slot);
    if (keys.has(slot.key)) out.push({ ...slot, key: slotKey() });
  }
  return out;
}

/**
 * Moves the selected slots (keeping their relative order) so they start at
 * position `target` in the list *without* them. Used by drag and drop and by
 * keyboard moves.
 */
export function moveSlots(
  slots: PageSlot[],
  keys: ReadonlySet<string>,
  target: number,
): PageSlot[] {
  const moving = slots.filter((slot) => keys.has(slot.key));
  if (moving.length === 0) return slots;
  const rest = slots.filter((slot) => !keys.has(slot.key));
  const at = Math.max(0, Math.min(rest.length, target));
  return [...rest.slice(0, at), ...moving, ...rest.slice(at)];
}

/** Target for moveSlots when dropping before the slot at `overIndex`. */
export function dropTarget(
  slots: PageSlot[],
  keys: ReadonlySet<string>,
  overIndex: number,
): number {
  let target = 0;
  for (let i = 0; i < Math.min(overIndex, slots.length); i++)
    if (!keys.has(slots[i].key)) target++;
  return target;
}

/** Moves one step left/right (keyboard). */
export function nudgeSlots(
  slots: PageSlot[],
  keys: ReadonlySet<string>,
  direction: -1 | 1,
): PageSlot[] {
  const first = slots.findIndex((slot) => keys.has(slot.key));
  if (first < 0) return slots;
  const rest = slots.filter((slot) => !keys.has(slot.key));
  const before = dropTarget(slots, keys, first);
  return moveSlots(
    slots,
    keys,
    Math.max(0, Math.min(rest.length, before + direction)),
  );
}

export function reverseSlots(slots: PageSlot[]) {
  return [...slots].reverse();
}

/** Bounded undo history. */
export interface History<T> {
  past: T[];
  present: T;
  future: T[];
}

export function historyOf<T>(present: T): History<T> {
  return { past: [], present, future: [] };
}

export function commit<T>(h: History<T>, next: T, limit = 50): History<T> {
  if (next === h.present) return h;
  return {
    past: [...h.past, h.present].slice(-limit),
    present: next,
    future: [],
  };
}

export function undo<T>(h: History<T>): History<T> {
  if (h.past.length === 0) return h;
  return {
    past: h.past.slice(0, -1),
    present: h.past[h.past.length - 1],
    future: [h.present, ...h.future],
  };
}

export function redo<T>(h: History<T>): History<T> {
  if (h.future.length === 0) return h;
  return {
    past: [...h.past, h.present],
    present: h.future[0],
    future: h.future.slice(1),
  };
}
