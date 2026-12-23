// Which values are graphs, their nodes/edges, and the search state (visited, queue,
// stack, current node). Pure. Detection needs a graph-like NAME plus a graph SHAPE, so
// ordinary 2D arrays (intervals, matrices of numbers) are not drawn as graphs.
import { deref, hasEntries, hasFields, hasItems, type Heap } from '../shared/heap';
import { isRef, type Step, type Value } from '../shared/trace';
import { toPlain, type Plain } from './values';

export type GraphKind = 'adjList' | 'adjDict' | 'edgeList' | 'matrix' | 'nodes';

export interface GraphModel {
  name: string;
  kind: GraphKind;
  nodes: string[];
  edges: { from: string; to: string; label?: string }[];
  directed: boolean;
}

const ADJ_NAMES = /^(graph|adj|adjacency|adj_?list|g|neighbors|nei|nbrs|children|edges_of)$/i;
const EDGE_NAMES = /^(edges|prerequisites|connections|roads|flights|times|tickets|trust|relations|pairs)$/i;
const DIRECTED_EDGE_NAMES = /^(prerequisites|flights|times|tickets|trust)$/i;
const MATRIX_NAMES = /^(isConnected|graph|adj|adjacency|matrix|M)$/;

const idOf = (p: Plain): string | null =>
  typeof p === 'number' || typeof p === 'string' ? String(p) : null;

function prims(v: Value, heap: Heap): Plain[] | null {
  const o = deref(v, heap);
  if (!o || !hasItems(o)) return null;
  const out: Plain[] = [];
  for (const x of o.items) {
    if (isRef(x)) return null;
    out.push(toPlain(x, heap));
  }
  return out;
}

function symmetric(edges: { from: string; to: string }[]): boolean {
  const s = new Set(edges.map((e) => `${e.from}→${e.to}`));
  return edges.every((e) => s.has(`${e.to}→${e.from}`));
}

/** Undirected graphs list each edge twice; keep one of each pair for drawing. */
function dedupeUndirected(edges: { from: string; to: string; label?: string }[]) {
  const seen = new Set<string>();
  const out: { from: string; to: string; label?: string }[] = [];
  for (const e of edges) {
    const [a, b] = [e.from, e.to].sort();
    const k = `${a}—${b}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ ...e, from: a!, to: b! }); // one canonical orientation per undirected edge
  }
  return out;
}

export function detectGraph(name: string, v: Value, heap: Heap): GraphModel | null {
  const o = deref(v, heap);
  if (!o) return null;
  const bare = name.replace(/^self\./, '');

  // LeetCode's graph Node (val + neighbors).
  if (hasFields(o) && 'neighbors' in o.fields && 'val' in o.fields && isRef(v)) {
    const nodes = new Map<string, string>(); // ref -> label
    const edges: { from: string; to: string }[] = [];
    const queue = [v.ref];
    while (queue.length && nodes.size < 300) {
      const r = queue.shift()!;
      if (nodes.has(r)) continue;
      const n = heap[r];
      if (!n || !hasFields(n)) continue;
      nodes.set(r, String(toPlain(n.fields.val!, heap)));
      const nbrs = deref(n.fields.neighbors, heap);
      if (nbrs && hasItems(nbrs)) {
        for (const x of nbrs.items) {
          if (!isRef(x)) continue;
          edges.push({ from: r, to: x.ref });
          queue.push(x.ref);
        }
      }
    }
    const label = (r: string) => nodes.get(r) ?? '?';
    const e = edges.filter((x) => nodes.has(x.to)).map((x) => ({ from: label(x.from), to: label(x.to) }));
    const directed = !symmetric(e);
    return { name, kind: 'nodes', nodes: [...new Set(nodes.values())], edges: directed ? e : dedupeUndirected(e), directed };
  }

  // dict: node -> list/set of nodes
  if (hasEntries(o) && ADJ_NAMES.test(bare)) {
    const nodes = new Set<string>();
    const edges: { from: string; to: string }[] = [];
    for (const [k, val] of o.entries) {
      const from = idOf(toPlain(k, heap));
      const targets = prims(val, heap);
      if (from === null || !targets) return null;
      nodes.add(from);
      for (const t of targets) {
        const to = idOf(Array.isArray(t) ? null : t);
        if (to === null) continue;
        nodes.add(to);
        edges.push({ from, to });
      }
    }
    const directed = !symmetric(edges);
    return { name, kind: 'adjDict', nodes: [...nodes], edges: directed ? edges : dedupeUndirected(edges), directed };
  }

  if (!hasItems(o) || o.t === 'set') return null;
  const rows = o.items.map((x) => (isRef(x) ? prims(x, heap) : null));
  if (rows.some((r) => r === null)) return null;
  const grid = rows as Plain[][];
  const n = grid.length;

  // Square 0/1 matrix.
  if (MATRIX_NAMES.test(bare) && n > 0 && grid.every((r) => r.length === n && r.every((x) => x === 0 || x === 1))) {
    const edges: { from: string; to: string }[] = [];
    grid.forEach((r, i) => r.forEach((x, j) => x === 1 && i !== j && edges.push({ from: String(i), to: String(j) })));
    const directed = !symmetric(edges);
    return { name, kind: 'matrix', nodes: grid.map((_, i) => String(i)), edges: directed ? edges : dedupeUndirected(edges), directed };
  }

  // Edge list: [[u, v], ...] or [[u, v, w], ...]
  if (EDGE_NAMES.test(bare) && grid.every((r) => r.length === 2 || r.length === 3)) {
    const nodes = new Set<string>();
    const edges = grid.map((r) => {
      const from = String(r[DIRECTED_EDGE_NAMES.test(bare) && bare.toLowerCase() === 'prerequisites' ? 1 : 0]);
      const to = String(r[DIRECTED_EDGE_NAMES.test(bare) && bare.toLowerCase() === 'prerequisites' ? 0 : 1]);
      nodes.add(from);
      nodes.add(to);
      return { from, to, label: r.length === 3 ? String(r[2]) : undefined };
    });
    return { name, kind: 'edgeList', nodes: [...nodes], edges, directed: DIRECTED_EDGE_NAMES.test(bare) };
  }

  // Adjacency list: graph[i] = neighbours of i, all valid indices.
  if (ADJ_NAMES.test(bare) && grid.every((r) => r.every((x) => typeof x === 'number' && Number.isInteger(x) && x >= 0 && x < n))) {
    const edges: { from: string; to: string }[] = [];
    grid.forEach((r, i) => r.forEach((x) => edges.push({ from: String(i), to: String(x) })));
    const directed = !symmetric(edges);
    return { name, kind: 'adjList', nodes: grid.map((_, i) => String(i)), edges: directed ? edges : dedupeUndirected(edges), directed };
  }
  return null;
}

export interface SearchState {
  visited: Set<string>;
  queue: string[]; // front first
  stack: string[]; // bottom first
  current: Set<string>;
}

const VISITED = /^(visited|seen|vis|explored|done|visit)$/i;
const QUEUE = /^(q|queue|dq|bfs|frontier|que)$/i;
const STACK = /^(stack|st|stk|dfs)$/i;
// The node being processed. `u`/`v` count only if none of the main names exist (they are
// often left over from building the graph).
const CURRENT = /^(node|cur|curr|current|course|city|vertex)$/i;
const CURRENT_FALLBACK = /^(u|v)$/i;

function nodeIds(v: Value, heap: Heap): string[] {
  const p = toPlain(v, heap);
  const one = (x: Plain): string | null => {
    if (typeof x === 'number' || typeof x === 'string') return String(x);
    if (Array.isArray(x) && x.length > 0) return one(x[0]!); // (node, dist) tuples
    if (x && typeof x === 'object' && '$obj' in x && x.fields.val !== undefined) return one(x.fields.val);
    return null;
  };
  if (Array.isArray(p)) {
    // A list of booleans indexed by node: visited[i] = True
    if (p.length > 0 && p.every((x) => typeof x === 'boolean')) return p.flatMap((x, i) => (x ? [String(i)] : []));
    return p.map(one).filter((x): x is string => x !== null);
  }
  if (p && typeof p === 'object' && '$set' in p) return p.$set.map(one).filter((x): x is string => x !== null);
  if (p && typeof p === 'object' && '$dict' in p) return p.$dict.map(([k]) => one(k)).filter((x): x is string => x !== null);
  const single = one(p);
  return single === null ? [] : [single];
}

export function searchState(locals: Record<string, Value>, heap: Heap): SearchState {
  const s: SearchState = { visited: new Set(), queue: [], stack: [], current: new Set() };
  const hasMain = Object.keys(locals).some((n) => CURRENT.test(n.replace(/^self\./, '')));
  for (const [name, v] of Object.entries(locals)) {
    const bare = name.replace(/^self\./, '');
    if (VISITED.test(bare)) nodeIds(v, heap).forEach((x) => s.visited.add(x));
    else if (QUEUE.test(bare)) s.queue.push(...nodeIds(v, heap));
    else if (STACK.test(bare)) s.stack.push(...nodeIds(v, heap));
    else if (CURRENT.test(bare) || (!hasMain && CURRENT_FALLBACK.test(bare))) {
      if (!isRef(v) || hasFields(heap[v.ref] ?? { t: '', fields: {} })) nodeIds(v, heap).forEach((x) => s.current.add(x));
    }
  }
  return s;
}

/** Union of a graph's nodes/edges over all recorded steps (for a layout that doesn't jump). */
export function unionGraph(steps: Step[], name: string): GraphModel | null {
  let acc: GraphModel | null = null;
  const nodes = new Set<string>();
  const edges = new Map<string, { from: string; to: string; label?: string }>();
  const stride = Math.max(1, Math.floor(steps.length / 400));
  for (let i = 0; i < steps.length; i += stride) {
    const s = steps[i]!;
    for (const f of s.stack) {
      const v = f.locals[name];
      if (!v) continue;
      const g = detectGraph(name, v, s.heap);
      if (!g) continue;
      acc ??= g;
      g.nodes.forEach((n) => nodes.add(n));
      g.edges.forEach((e) => edges.set(`${e.from}→${e.to}`, e));
    }
  }
  const last = steps.at(-1);
  if (last) {
    for (const f of last.stack) {
      const v = f.locals[name];
      const g = v ? detectGraph(name, v, last.heap) : null;
      if (g) {
        acc ??= g;
        g.nodes.forEach((n) => nodes.add(n));
        g.edges.forEach((e) => edges.set(`${e.from}→${e.to}`, e));
      }
    }
  }
  if (!acc) return null;
  // Direction comes from the final state: a graph is briefly asymmetric while being built.
  let directed = acc.directed;
  if (last) {
    for (const f of last.stack) {
      const v = f.locals[name];
      const g = v ? detectGraph(name, v, last.heap) : null;
      if (g) directed = g.directed;
    }
  }
  const all = [...edges.values()];
  return { ...acc, directed, nodes: [...nodes], edges: directed ? all : dedupeUndirected(all) };
}
