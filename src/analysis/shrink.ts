// Candidate generator for shrinking a failing input. Pure.
// Works on the test case as JSON lines (one per parameter). Removal candidates come
// first (big chunks, then smaller), then value simplifications. The shrink loop takes
// the first candidate that still fails and starts over from it.
import type { Constraints } from '../leetcode/constraints';
import type { MetaParam } from '../shared/metadata';

type J = unknown;

function isSeqType(t: string): boolean {
  return /\[\]$|^list<|^ListNode$|^TreeNode$|^string$/i.test(t);
}
function is2D(t: string): boolean {
  return /\[\]\[\]$|^list<list</i.test(t);
}
function isIntType(t: string): boolean {
  return /^(integer|long)$/.test(t);
}
function isNumSeq(t: string): boolean {
  return /^(integer|long|double)\[\]$|^list<(integer|long|double)>$|^ListNode$|^TreeNode$/i.test(t);
}

/** Chunk removals: halves, quarters, … single items. */
function* removals(len: number, min: number): Generator<[number, number]> {
  for (let size = Math.floor(len / 2) || 1; size >= 1; size = size === 1 ? 0 : Math.max(1, Math.floor(size / 2))) {
    if (len - size < min) continue;
    for (let start = 0; start + size <= len; start += size) yield [start, size];
  }
}

function simplerNumbers(v: number, [lo, hi]: [number, number]): number[] {
  const out = new Set<number>();
  for (const c of [0, Math.trunc(v / 2), v - Math.sign(v)]) {
    if (c !== v && c >= lo && c <= hi && Math.abs(c) < Math.abs(v)) out.add(c);
  }
  if (lo > 0 && v > lo) out.add(lo);
  return [...out];
}

export function* shrinkCandidates(params: MetaParam[], lines: string[], c: Constraints): Generator<string[]> {
  const vals: J[] = lines.map((l) => JSON.parse(l));
  const emit = (i: number, v: J): string[] => {
    const next = [...lines];
    next[i] = JSON.stringify(v);
    return next;
  };

  // 1. Remove parts of sequences.
  for (let i = 0; i < params.length; i++) {
    const p = params[i]!;
    const v = vals[i];
    if (!isSeqType(p.type)) continue;
    const min = Math.max(p.type === 'TreeNode' ? 0 : 0, c.minSizes[p.name] ?? 0);
    if (typeof v === 'string') {
      for (const [s, n] of removals(v.length, min)) yield emit(i, v.slice(0, s) + v.slice(s + n));
    } else if (Array.isArray(v)) {
      for (const [s, n] of removals(v.length, min)) yield emit(i, [...v.slice(0, s), ...v.slice(s + n)]);
      // Columns of a rectangular grid.
      if (is2D(p.type) && v.length > 0 && v.every((r) => Array.isArray(r) && r.length === (v[0] as J[]).length)) {
        const cols = (v[0] as J[]).length;
        for (const [s, n] of removals(cols, Math.max(1, c.minSizes[p.name] ?? 1))) {
          yield emit(i, (v as J[][]).map((r) => [...r.slice(0, s), ...r.slice(s + n)]));
        }
      }
    }
  }

  // 2. Simpler values: numbers toward 0, characters toward 'a'.
  for (let i = 0; i < params.length; i++) {
    const p = params[i]!;
    const v = vals[i];
    const range = c.values[p.name] ?? [-1e18, 1e18];
    if (isIntType(p.type) && typeof v === 'number') {
      for (const x of simplerNumbers(v, range)) yield emit(i, x);
    } else if (isNumSeq(p.type) && Array.isArray(v)) {
      for (let k = 0; k < v.length; k++) {
        const x = v[k];
        if (typeof x !== 'number') continue;
        for (const y of simplerNumbers(x, range)) {
          const next = [...v];
          next[k] = y;
          yield emit(i, next);
        }
      }
    } else if (p.type === 'string' && typeof v === 'string') {
      for (let k = 0; k < v.length; k++) if (v[k] !== 'a') yield emit(i, v.slice(0, k) + 'a' + v.slice(k + 1));
    }
  }
}

/** Rough size of a test case, for progress messages. */
export function inputSize(lines: string[]): number {
  let n = 0;
  for (const l of lines) {
    const v: J = JSON.parse(l);
    n += typeof v === 'string' ? v.length : Array.isArray(v) ? v.flat(2).length : 1;
  }
  return n;
}
