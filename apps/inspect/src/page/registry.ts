/**
 * Maps page elements to numeric ids so plain data (scan results, UI state)
 * can refer to them without holding strong references.
 */
let next = 1;
const refs = new Map<number, WeakRef<Element>>();
const ids = new WeakMap<Element, number>();
const MAX_REFS = 200_000;

export function idOf(element: Element): number {
  let id = ids.get(element);
  if (id) return id;
  if (refs.size >= MAX_REFS) {
    // Drop collected entries before growing further.
    for (const [key, ref] of refs) if (!ref.deref()) refs.delete(key);
  }
  id = next++;
  ids.set(element, id);
  refs.set(id, new WeakRef(element));
  return id;
}

/** The element for an id, if it still exists and is in the document. */
export function elementOf(id: number): Element | null {
  const element = refs.get(id)?.deref();
  if (!element) {
    refs.delete(id);
    return null;
  }
  return element.isConnected ? element : null;
}
