// What changed between two consecutive steps. Pure.
import { hasEntries, hasFields, hasItems, type Heap } from '../shared/heap';
import type { Frame, HeapObj, Step, Value } from '../shared/trace';

export interface StepDiff {
  /** locals (of the compared frame) whose value differs from the previous step */
  changedLocals: Set<string>;
  /** heap refs whose own contents changed (items/entries/fields) */
  changedRefs: Set<string>;
  /** heap refs that did not exist in the previous step */
  newRefs: Set<string>;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function diffFrames(prev: Frame | undefined, cur: Frame): Set<string> {
  const out = new Set<string>();
  for (const [name, v] of Object.entries(cur.locals)) {
    if (!prev || !(name in prev.locals) || !same(prev.locals[name], v)) out.add(name);
  }
  return out;
}

export function diffHeaps(prev: Heap | undefined, cur: Heap): { changedRefs: Set<string>; newRefs: Set<string> } {
  const changedRefs = new Set<string>();
  const newRefs = new Set<string>();
  for (const [ref, obj] of Object.entries(cur)) {
    const old = prev?.[ref];
    if (!old) newRefs.add(ref);
    else if (!same(old, obj)) changedRefs.add(ref);
  }
  return { changedRefs, newRefs };
}

/** Diff for the frame with `frameId` (defaults to the innermost frame of `cur`). */
export function diffSteps(prev: Step | undefined, cur: Step, frameId?: number): StepDiff {
  const fid = frameId ?? cur.stack.at(-1)?.frameId;
  const curFrame = cur.stack.find((f) => f.frameId === fid);
  const prevFrame = prev?.stack.find((f) => f.frameId === fid);
  const changedLocals = curFrame ? diffFrames(prevFrame, curFrame) : new Set<string>();
  // A brand-new call: its arguments are "new", not "changed" — don't flash everything.
  if (curFrame && !prevFrame) changedLocals.clear();
  return { changedLocals, ...diffHeaps(prev?.heap, cur.heap) };
}

/** Which slots inside one object changed: indices for lists, field names, key previews for dicts. */
export function changedSlots(prev: HeapObj | undefined, cur: HeapObj): Set<string> {
  const out = new Set<string>();
  if (!prev) return out;
  if (hasItems(cur)) {
    const old: Value[] = hasItems(prev) ? prev.items : [];
    cur.items.forEach((v, i) => {
      if (i >= old.length || !same(old[i], v)) out.add(String(i));
    });
  } else if (hasFields(cur)) {
    const old = hasFields(prev) ? prev.fields : {};
    for (const [k, v] of Object.entries(cur.fields)) if (!same(old[k], v)) out.add(k);
  } else if (hasEntries(cur)) {
    const old = new Map((hasEntries(prev) ? prev.entries : []).map(([k, v]) => [JSON.stringify(k), v]));
    for (const [k, v] of cur.entries) {
      const key = JSON.stringify(k);
      if (!old.has(key) || !same(old.get(key), v)) out.add(key);
    }
  }
  return out;
}
