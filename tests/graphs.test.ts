import { describe, expect, it } from 'vitest';
import { detectGraph, searchState, unionGraph } from '../src/analysis/graphs';
import type { Heap } from '../src/shared/heap';
import type { Value } from '../src/shared/trace';
import { py, trace } from './helpers/tracer';

describe('graphs', () => {
  const int = (v: number): Value => ({ t: 'int', v });
  const list = (...xs: Value[]) => ({ t: 'list' as const, items: xs });

  it('adjacency lists, matrices, edge lists, dicts; intervals are not graphs', () => {
    const heap: Heap = {
      g: list({ ref: 'a' }, { ref: 'b' }, { ref: 'c' }),
      a: list(int(1), int(2)),
      b: list(int(0)),
      c: list(int(0)),
      m: list({ ref: 'm0' }, { ref: 'm1' }),
      m0: list(int(1), int(1)),
      m1: list(int(1), int(1)),
      p: list({ ref: 'p0' }),
      p0: list(int(1), int(0)),
      iv: list({ ref: 'i0' }, { ref: 'i1' }),
      i0: list(int(1), int(3)),
      i1: list(int(2), int(6)),
      d: { t: 'dict', entries: [[int(0), { ref: 'd0' }], [int(1), { ref: 'd1' }]] },
      d0: list(int(1)),
      d1: list(int(0)),
    };
    const adj = detectGraph('graph', { ref: 'g' }, heap)!;
    expect(adj).toMatchObject({ kind: 'adjList', nodes: ['0', '1', '2'], directed: false });
    expect(adj.edges).toHaveLength(2); // undirected: each edge once
    expect(detectGraph('isConnected', { ref: 'm' }, heap)).toMatchObject({ kind: 'matrix', edges: [{ from: '0', to: '1' }] });
    // prerequisites [a, b]: take b before a, so the edge is b -> a
    expect(detectGraph('prerequisites', { ref: 'p' }, heap)).toMatchObject({ kind: 'edgeList', directed: true, edges: [{ from: '0', to: '1' }] });
    expect(detectGraph('intervals', { ref: 'iv' }, heap)).toBeNull();
    expect(detectGraph('nums', { ref: 'g' }, heap)).toBeNull(); // right shape, wrong name
    expect(detectGraph('adj', { ref: 'd' }, heap)).toMatchObject({ kind: 'adjDict', nodes: ['0', '1'] });
  });

  it('BFS trace: search state and a stable union graph', async () => {
    const code = py(
      'class Solution:',
      '    def bfs(self, n: int, edges: List[List[int]]) -> List[int]:',
      '        graph = defaultdict(list)',
      '        for u, v in edges:',
      '            graph[u].append(v)',
      '            graph[v].append(u)',
      '        seen = {0}',
      '        q = deque([0])',
      '        order = []',
      '        while q:',
      '            node = q.popleft()',
      '            order.append(node)',
      '            for nxt in graph[node]:',
      '                if nxt not in seen:',
      '                    seen.add(nxt)',
      '                    q.append(nxt)',
      '        return order',
    );
    const t = await trace(code, 'bfs', [{ name: 'n', type: 'integer' }, { name: 'edges', type: 'integer[][]' }], '4\n[[0,1],[0,2],[2,3]]');
    expect(t.result && t.resultHeap).toBeTruthy();
    // A step in the middle of the BFS: node 0 dequeued, 1 and 2 queued.
    const s = t.steps.find((st) => st.line === 11 && st.stack[0]!.locals.order && JSON.stringify(t.steps).length > 0 && searchState(st.stack[0]!.locals, st.heap).visited.size === 3)!;
    const st = searchState(s.stack[0]!.locals, s.heap);
    expect([...st.visited].sort()).toEqual(['0', '1', '2']);
    expect(st.queue).toEqual(['1', '2']);
    const g = detectGraph('graph', s.stack[0]!.locals.graph!, s.heap)!;
    expect(g.kind).toBe('adjDict');
    const u = unionGraph(t.steps, 'graph')!;
    expect(u.nodes.sort()).toEqual(['0', '1', '2', '3']);
    expect(u.edges).toHaveLength(3); // undirected: one canonical edge each, no reversed duplicates
    expect(st.current).toEqual(new Set(['0'])); // `node`, not the leftover u/v from building the graph
    const early = t.steps.find((x) => x.line === 5)!; // graph only partly built
    expect(detectGraph('graph', early.stack[0]!.locals.graph!, early.heap)!.nodes.length).toBeLessThan(4);
  });
});
