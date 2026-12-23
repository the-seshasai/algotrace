// Named edge cases from the parameter types and the parsed constraints. Pure.
// One parameter varies at a time; the others keep their values from a base test case
// (normally Example 1), so multi-parameter problems stay mostly valid.
import type { Constraints } from '../leetcode/constraints';
import type { MetaParam } from '../shared/metadata';
import { rng } from './inputGen';

export interface EdgeCase {
  name: string;
  param: string;
  testcase: string;
}

const LARGE_CAP = 2000;
const GRAPH_EDGE_NAMES = /^(edges|prerequisites|connections|roads|flights|times|pairs|tickets|trust|relations)$/i;

type J = unknown;

function clampRange(c: Constraints, name: string, fallback: [number, number]): [number, number] {
  const r = c.values[name] ?? fallback;
  return [Math.max(r[0], -1e9), Math.min(r[1], 1e9)];
}
const clamp = (v: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, v));
const seq = (n: number, f: (i: number) => J) => Array.from({ length: n }, (_, i) => f(i));

function intArrayCases(name: string, c: Constraints): [string, J][] {
  const min = c.minSizes[name] ?? 0;
  const max = c.sizes[name] ?? LARGE_CAP;
  const r = clampRange(c, name, [-1000, 1000]);
  const fit = (n: number) => Math.min(max, Math.max(min, n));
  const v = (x: number) => clamp(x, r);
  const out: [string, J][] = [];
  if (min <= 0) out.push(['empty', []]);
  if (min <= 1) out.push(['single element', [v(1)]]);
  if (min <= 2 && max >= 2) out.push(['two elements', [v(1), v(2)]]);
  out.push(['all equal', seq(fit(5), () => v(7))]);
  out.push(['sorted ascending', seq(fit(6), (i) => v(i + 1))]);
  out.push(['sorted descending', seq(fit(6), (i) => v(6 - i))]);
  if (r[0] < 0) out.push(['all negative', seq(fit(5), (i) => v(-(i + 1)))]);
  if (r[0] <= 0 && r[1] >= 0) out.push(['all zeros', seq(fit(4), () => 0)]);
  out.push(['minimum values', seq(fit(3), () => r[0])]);
  out.push(['maximum values', seq(fit(3), () => r[1])]);
  const big = Math.min(max, LARGE_CAP);
  if (big > 6) {
    const rand = rng(big);
    out.push([`large (n = ${big})`, seq(big, () => r[0] + Math.floor(rand() * (r[1] - r[0] + 1)))]);
  }
  return out;
}

function stringCases(name: string, c: Constraints, alphabet: string): [string, J][] {
  const min = c.minSizes[name] ?? 0;
  const max = c.sizes[name] ?? LARGE_CAP;
  const a = alphabet[0]!;
  const out: [string, J][] = [];
  if (min <= 0) out.push(['empty string', '']);
  if (min <= 1) out.push(['one character', a]);
  out.push(['all the same character', a.repeat(Math.min(max, Math.max(min, 5)))]);
  out.push(['palindrome', alphabet.slice(0, 3) + alphabet[1] + alphabet[0]]);
  out.push(['all distinct', alphabet.slice(0, Math.min(max, Math.max(min, Math.min(10, alphabet.length))))]);
  const big = Math.min(max, LARGE_CAP);
  if (big > 10) {
    const rand = rng(big);
    out.push([`large (length ${big})`, seq(big, () => alphabet[Math.floor(rand() * alphabet.length)]).join('')]);
  }
  return out.filter(([, s]) => (s as string).length >= min);
}

function intCases(name: string, c: Constraints, sizeOf: (p: string) => number | undefined): [string, J][] {
  const bound = c.boundedBy[name];
  if (bound) {
    const n = sizeOf(bound);
    const lo = c.values[name]?.[0] ?? 1;
    return n === undefined ? [[`${name} = ${lo}`, lo]] : [[`${name} = ${lo} (smallest)`, lo], [`${name} = ${n} (= length of ${bound})`, n]];
  }
  const r = clampRange(c, name, [-1e9, 1e9]);
  const out: [string, J][] = [];
  const push = (label: string, v: number) => {
    if (v >= r[0] && v <= r[1] && !out.some(([, x]) => x === v)) out.push([label, v]);
  };
  if (c.values[name]) {
    push(`${name} = minimum (${r[0]})`, r[0]);
    push(`${name} = maximum (${r[1]})`, r[1]);
  }
  push(`${name} = 0`, 0);
  push(`${name} = 1`, 1);
  push(`${name} = -1`, -1);
  return out;
}

function treeCases(name: string, c: Constraints): [string, J][] {
  const min = c.minSizes[name] ?? 0;
  const r = clampRange(c, name, [-1000, 1000]);
  const v = (x: number) => clamp(x, r);
  const out: [string, J][] = [];
  if (min <= 0) out.push(['empty tree', []]);
  if (min <= 1) out.push(['single node', [v(1)]]);
  out.push(['left-skewed', [v(1), v(2), null, v(3), null, v(4)]]);
  out.push(['right-skewed', [v(1), null, v(2), null, v(3), null, v(4)]]);
  out.push(['complete tree', seq(7, (i) => v(i + 1))]);
  out.push(['all equal values', seq(7, () => v(1))]);
  if (r[0] < 0) out.push(['negative values', seq(5, (i) => v(-(i + 1)))]);
  return out;
}

function listCases(name: string, c: Constraints): [string, J][] {
  const min = c.minSizes[name] ?? 0;
  const max = Math.min(c.sizes[name] ?? 1000, 1000);
  const r = clampRange(c, name, [-1000, 1000]);
  const out: [string, J][] = [];
  if (min <= 0) out.push(['empty list', []]);
  if (min <= 1) out.push(['single node', [clamp(1, r)]]);
  if (min <= 2) out.push(['two nodes', [clamp(1, r), clamp(2, r)]]);
  out.push(['all equal values', seq(Math.max(min, 4), () => clamp(1, r))]);
  out.push([`long (${max} nodes)`, seq(max, (i) => clamp(i, r))]);
  return out;
}

function gridCases(name: string, c: Constraints, binary: boolean): [string, J][] {
  const ch = binary ? ['1', '0'] : ['a', 'b'];
  const grid = (n: number, m: number, f: (i: number, j: number) => string) => seq(n, (i) => seq(m, (j) => f(i, j)));
  return [
    ['1×1 grid', grid(1, 1, () => ch[0]!)],
    ['single row', grid(1, 5, (_, j) => ch[j % 2]!)],
    ['single column', grid(5, 1, (i) => ch[i % 2]!)],
    [`all ${ch[0]}`, grid(3, 3, () => ch[0]!)],
    [`all ${ch[1]}`, grid(3, 3, () => ch[1]!)],
    ['checkerboard', grid(4, 4, (i, j) => ch[(i + j) % 2]!)],
  ];
}

function edgeListCases(name: string, base: J): [string, J][] {
  const out: [string, J][] = [['no edges', []]];
  const pairsOf = Array.isArray(base) ? (base as J[][]).filter((e) => Array.isArray(e)) : [];
  const width = pairsOf[0]?.length ?? 2;
  const e = (a: number, b: number): J[] => (width >= 3 ? [a, b, 1] : [a, b]);
  out.push(['single edge', [e(0, 1)]]);
  out.push(['two separate components', [e(0, 1), e(2, 3)]]);
  out.push(['cycle', [e(0, 1), e(1, 2), e(2, 0)]]);
  out.push(['self-loop', [e(0, 0)]]);
  out.push(['duplicate edge', [e(0, 1), e(0, 1)]]);
  return out;
}

function int2dCases(name: string, c: Constraints): [string, J][] {
  const min = c.minSizes[name] ?? 0;
  const r = clampRange(c, name, [-1000, 1000]);
  const v = (x: number) => clamp(x, r);
  const out: [string, J][] = [];
  if (min <= 0) out.push(['empty', []]);
  if (min <= 1) out.push(['single row', [[v(1), v(2)]]]);
  out.push(['duplicate rows', [[v(1), v(2)], [v(1), v(2)]]]);
  out.push(['nested / overlapping rows', [[v(1), v(10)], [v(2), v(3)], [v(4), v(5)]]]);
  out.push(['touching rows', [[v(1), v(2)], [v(2), v(3)]]]);
  return out;
}

export function edgeCases(params: MetaParam[], c: Constraints, baseTestcase: string): EdgeCase[] {
  const baseLines = baseTestcase.split('\n').filter((l) => l.trim() !== '');
  if (baseLines.length !== params.length) return [];
  const base: J[] = baseLines.map((l) => {
    try {
      return JSON.parse(l);
    } catch {
      return null;
    }
  });
  const binaryGrid = c.items.some((s) => /'0' or '1'/.test(s));
  const lowerOnly = c.items.some((s) => /lowercase/i.test(s));
  const digitsOnly = c.items.some((s) => /only digits|consists of digits/i.test(s));
  const alphabet = digitsOnly ? '0123456789' : lowerOnly ? 'abcdefghijklmnopqrstuvwxyz' : 'abcdefghijklmnopqrstuvwxyz';
  const sizeOf = (p: string) => {
    const i = params.findIndex((x) => x.name === p);
    const v = base[i];
    return Array.isArray(v) ? v.length : typeof v === 'string' ? v.length : undefined;
  };
  const multi = params.length > 1;
  const out: EdgeCase[] = [];
  const seen = new Set<string>([baseLines.join('\n')]);

  params.forEach((p, i) => {
    const t = p.type;
    let cases: [string, J][] = [];
    if (/^(integer|long)$/.test(t)) cases = intCases(p.name, c, sizeOf);
    else if (t === 'string') cases = stringCases(p.name, c, alphabet);
    else if (t === 'TreeNode') cases = treeCases(p.name, c);
    else if (t === 'ListNode') cases = listCases(p.name, c);
    else if (/^character\[\]\[\]$|^list<list<character>>$/i.test(t)) cases = gridCases(p.name, c, binaryGrid);
    else if (/^(integer|long)\[\]\[\]$|^list<list<(integer|long)>>$/i.test(t)) {
      cases = GRAPH_EDGE_NAMES.test(p.name) ? edgeListCases(p.name, base[i]) : int2dCases(p.name, c);
    } else if (/^(integer|long|double)\[\]$|^list<(integer|long|double)>$/i.test(t)) cases = intArrayCases(p.name, c);
    else if (t === 'boolean') cases = [['true', true], ['false', false]];
    for (const [label, value] of cases) {
      const lines = [...baseLines];
      lines[i] = JSON.stringify(value);
      const tc = lines.join('\n');
      if (seen.has(tc)) continue;
      seen.add(tc);
      out.push({ name: multi && !label.startsWith(`${p.name} `) ? `${p.name}: ${label}` : label, param: p.name, testcase: tc });
    }
  });
  return out;
}
