// Expectation markers: "at this step, `best` should be 5". Pure.
import type { Step, Value } from '../shared/trace';
import { canon, LiteralError, parsePyLiteral, plainEqual, toPlain, type Plain } from './values';

export interface Marker {
  id: string;
  step: number; // step index the expectation is about
  frameId: number;
  func: string;
  name: string; // local name, or "self.x"
  expected: string; // Python literal as typed
}

export interface MarkerResult {
  marker: Marker;
  actual: Plain | undefined; // undefined: variable not defined at that step
  expected: Plain | null;
  parseError?: string;
  ok: boolean;
  /** the step whose line wrote the current (wrong) value */
  lastWrite?: { step: number; line: number };
}

/** Value of a local (or "self.field") in the given frame at a step, as Plain. */
export function valueAt(steps: Step[], i: number, frameId: number, name: string): Plain | undefined {
  const s = steps[i];
  const f = s?.stack.find((fr) => fr.frameId === frameId);
  if (!s || !f) return undefined;
  let v: Value | undefined;
  if (name.startsWith('self.')) {
    const self = f.locals.self;
    const obj = self && 'ref' in self ? s.heap[self.ref] : undefined;
    v = obj && 'fields' in obj ? obj.fields[name.slice(5)] : undefined;
  } else v = f.locals[name];
  return v === undefined ? undefined : toPlain(v, s.heap);
}

/**
 * Walk back from step i to the step where the variable got its current value.
 * Line events snapshot the state *before* a line runs, so if the value differs at
 * step j but not at j+1, the line of step j wrote it.
 */
export function lastWrite(steps: Step[], i: number, frameId: number, name: string): { step: number; line: number } | null {
  const now = valueAt(steps, i, frameId, name);
  if (now === undefined) return null;
  const key = canon(now);
  for (let j = i - 1; j >= 0; j--) {
    const v = valueAt(steps, j, frameId, name);
    if (v === undefined || canon(v) !== key) return { step: j, line: steps[j]!.line };
  }
  return null;
}

export function evaluateMarker(steps: Step[], m: Marker): MarkerResult {
  let expected: Plain | null = null;
  try {
    expected = parsePyLiteral(m.expected);
  } catch (e) {
    return {
      marker: m,
      actual: valueAt(steps, m.step, m.frameId, m.name),
      expected: null,
      parseError: e instanceof LiteralError ? e.message : String(e),
      ok: false,
    };
  }
  const actual = valueAt(steps, m.step, m.frameId, m.name);
  const ok = actual !== undefined && plainEqual(actual, expected);
  return {
    marker: m,
    actual,
    expected,
    ok,
    lastWrite: ok ? undefined : (lastWrite(steps, m.step, m.frameId, m.name) ?? undefined),
  };
}

/** The earliest marker (by step) whose expectation doesn't hold. */
export function firstMismatch(steps: Step[], markers: Marker[]): MarkerResult | null {
  for (const m of [...markers].sort((a, b) => a.step - b.step)) {
    const r = evaluateMarker(steps, m);
    if (!r.ok) return r;
  }
  return null;
}
