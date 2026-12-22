// Generates LeetCode-format test cases of a chosen size, for the complexity probe. Pure
// (seeded). The inputs respect the parsed constraints where possible, but can't know
// problem-specific rules ("array is sorted", "valid BST"), so callers must expect errors.
import type { Constraints } from '../leetcode/constraints';
import type { MetaParam } from '../shared/metadata';

export type Pattern = 'random' | 'sorted' | 'reversed' | 'equal';
export const PATTERNS: Pattern[] = ['random', 'sorted', 'reversed', 'equal'];

export interface SizePlan {
  param: string; // the parameter whose size we grow
  kind: 'collection' | 'grid' | 'scalar';
  maxN: number; // biggest n allowed by the constraints (cells for grids)
  fromConstraints: boolean;
  unit: string; // what n counts, for messages
}

const DEFAULT_MAX = 10_000;

function isCollection(type: string): boolean {
  return /\[\]$|^list<|^string$|^ListNode$|^TreeNode$/i.test(type);
}
function isGrid(type: string): boolean {
  return /\[\]\[\]$|^list<list</i.test(type);
}

export function sizePlan(params: MetaParam[], c: Constraints): SizePlan | null {
  const coll = params.find((p) => isCollection(p.type));
  if (coll) {
    const max = c.sizes[coll.name];
    if (isGrid(coll.type) && /character|char/i.test(coll.type)) {
      const side = max ?? Math.round(Math.sqrt(DEFAULT_MAX));
      return { param: coll.name, kind: 'grid', maxN: side * side, fromConstraints: max !== undefined, unit: `cells of ${coll.name}` };
    }
    const unit = /Node$/.test(coll.type) ? `nodes in ${coll.name}` : `length of ${coll.name}`;
    return { param: coll.name, kind: 'collection', maxN: max ?? DEFAULT_MAX, fromConstraints: max !== undefined, unit };
  }
  const ints = params.filter((p) => /^(integer|long)$/.test(p.type));
  const scalar = ints.find((p) => p.name === 'n') ?? ints[0];
  if (!scalar) return null;
  const hi = c.values[scalar.name]?.[1];
  return {
    param: scalar.name,
    kind: 'scalar',
    maxN: Math.min(hi ?? DEFAULT_MAX, 1e9),
    fromConstraints: hi !== undefined,
    unit: scalar.name,
  };
}

/** Small deterministic RNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function range(c: Constraints, name: string, fallback: [number, number]): [number, number] {
  const r = c.values[name] ?? fallback;
  return [Math.max(r[0], -1e9), Math.min(r[1], 1e9)];
}

function ints(n: number, [lo, hi]: [number, number], pattern: Pattern, rand: () => number): number[] {
  if (pattern === 'equal') return Array<number>(n).fill(lo <= 0 && hi >= 0 ? 0 : lo);
  const xs = Array.from({ length: n }, () => lo + Math.floor(rand() * (hi - lo + 1)));
  if (pattern === 'sorted') xs.sort((a, b) => a - b);
  if (pattern === 'reversed') xs.sort((a, b) => b - a);
  return xs;
}

function letters(n: number, alphabet: string, pattern: Pattern, rand: () => number): string[] {
  if (pattern === 'equal') return Array<string>(n).fill(alphabet[0]!);
  const xs = Array.from({ length: n }, () => alphabet[Math.floor(rand() * alphabet.length)]!);
  if (pattern === 'sorted') xs.sort();
  if (pattern === 'reversed') xs.sort().reverse();
  return xs;
}

/** Level-order list for a complete tree, or a right-skewed chain for the "reversed" pattern. */
function treeList(values: number[], pattern: Pattern): (number | null)[] {
  if (pattern !== 'reversed') return values;
  const out: (number | null)[] = [];
  values.forEach((v, i) => {
    out.push(v);
    if (i < values.length - 1) out.push(null);
  });
  return out;
}

export function generateCase(
  params: MetaParam[],
  c: Constraints,
  plan: SizePlan,
  n: number,
  pattern: Pattern,
  seed = 1,
): string {
  const rand = rng(seed * 7919 + n);
  const binaryGrid = c.items.some((s) => /'0' or '1'/.test(s));
  const lines = params.map((p) => {
    const t = p.type;
    const size = Math.min(n, c.sizes[p.name] ?? n);
    if (plan.kind === 'scalar' && p.name === plan.param) return String(n);
    if (/^(integer|long)$/.test(t)) {
      const bound = c.boundedBy[p.name];
      if (bound) return String(1 + Math.floor(rand() * Math.max(1, Math.min(n, c.sizes[bound] ?? n))));
      const [lo, hi] = range(c, p.name, [0, Math.max(1, n)]);
      if (pattern === 'equal' && lo <= 0 && hi >= 0) return '0';
      return String(lo + Math.floor(rand() * (hi - lo + 1)));
    }
    if (t === 'double') return String(Math.round(rand() * 1000) / 10);
    if (t === 'boolean') return 'false';
    if (t === 'character') return '"a"';
    if (t === 'string') return JSON.stringify(letters(size, 'abcdefghijklmnopqrstuvwxyz', pattern, rand).join(''));
    if (/^character\[\]\[\]$|^list<list<character>>$/i.test(t)) {
      const side = Math.max(1, Math.round(Math.sqrt(plan.kind === 'grid' && p.name === plan.param ? n : size)));
      const alphabet = binaryGrid ? (pattern === 'equal' ? '1' : '01') : 'abcdefghijklmnopqrstuvwxyz';
      return JSON.stringify(Array.from({ length: side }, () => letters(side, alphabet, pattern === 'equal' ? 'equal' : 'random', rand)));
    }
    if (/^(integer|long)\[\]\[\]$|^list<list<(integer|long)>>$/i.test(t)) {
      const r = range(c, p.name, [-1000, 1000]);
      return JSON.stringify(Array.from({ length: size }, () => ints(2, r, 'random', rand)));
    }
    if (/^(integer|long|double)\[\]$|^list<(integer|long|double)>$/i.test(t)) {
      return JSON.stringify(ints(size, range(c, p.name, [-1000, 1000]), pattern, rand));
    }
    if (/^(string)\[\]$|^list<string>$/i.test(t)) {
      return JSON.stringify(Array.from({ length: size }, () => letters(3, 'abcdefghijklmnopqrstuvwxyz', 'random', rand).join('')));
    }
    if (/^character\[\]$|^list<character>$/i.test(t)) return JSON.stringify(letters(size, 'abcdefghijklmnopqrstuvwxyz', pattern, rand));
    if (t === 'ListNode') return JSON.stringify(ints(size, range(c, p.name, [-1000, 1000]), pattern, rand));
    if (t === 'TreeNode') return JSON.stringify(treeList(ints(size, range(c, p.name, [-1000, 1000]), pattern === 'reversed' ? 'random' : pattern, rand), pattern));
    throw new Error(`Can't generate inputs of type ${t}`);
  });
  return lines.join('\n');
}
