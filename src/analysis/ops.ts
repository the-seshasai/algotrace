// Design problems: one view per op (label, output, expected, verdict) and step -> op lookup. Pure.
import type { Heap } from '../shared/heap';
import type { Trace, Value } from '../shared/trace';

/** Formats a Value as LeetCode prints it (the UI passes ui/format's toLeetCode). */
export type FormatValue = (v: Value, heap: Heap) => string;

export interface OpView {
  index: number; // 0 = constructor
  name: string;
  label: string; // "getNewsFeed(1)"
  firstStep: number | null;
  lastStep: number | null;
  output: string; // LeetCode text: "null", "[6,5]"
  expected?: string;
  ok: boolean | null; // null: nothing to compare with (or the op raised)
  error?: string;
}

/** Normalise a JSON-ish answer so "[6, 5]" and "[6,5]" compare equal. */
function norm(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text));
  } catch {
    return text.replace(/\s+/g, '');
  }
}

/** Split LeetCode's expected list "[null,[5],...]" into one text per op. */
export function splitExpected(expected: string | undefined): string[] | null {
  if (expected === undefined) return null;
  try {
    const v: unknown = JSON.parse(expected);
    return Array.isArray(v) ? v.map((x) => JSON.stringify(x)) : null;
  } catch {
    return null;
  }
}

export function opViews(trace: Trace, fmt: FormatValue, expected?: string): OpView[] {
  const heap = trace.resultHeap ?? {};
  const exp = splitExpected(expected);
  return (trace.ops ?? []).map((op, i) => {
    const output = fmt(op.result, heap);
    const e = exp?.[i];
    return {
      index: i,
      name: op.name,
      label: `${op.name}(${op.args.map((a) => fmt(a, heap)).join(', ')})`,
      firstStep: op.firstStep,
      lastStep: op.lastStep,
      output,
      ...(e !== undefined ? { expected: e } : {}),
      ok: op.error ? false : e === undefined ? null : norm(output) === norm(e),
      ...(op.error ? { error: op.error } : {}),
    };
  });
}

/** The first op that is wrong (or raised), if any. */
export function firstWrongOp(views: OpView[]): OpView | null {
  return views.find((v) => v.ok === false) ?? null;
}

/** Index of the op a recorded step belongs to, or -1. Ops are in order with non-overlapping ranges. */
export function opAtStep(views: OpView[], step: number): number {
  let lo = 0;
  let hi = views.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const first = views[mid]!.firstStep;
    if (first === null || first > step) hi = mid - 1;
    else {
      found = mid;
      lo = mid + 1;
    }
  }
  const v = found >= 0 ? views[found]! : null;
  return v && v.lastStep !== null && step <= v.lastStep ? found : -1;
}
