import { describe, expect, it } from 'vitest';
import { edgeCases } from '../src/analysis/edgeCases';
import { buildExplainPrompt, defaultFocus, EXPLAIN_SYSTEM, traceWindow } from '../src/analysis/explainPrompt';
import { detectGraph, searchState, unionGraph } from '../src/analysis/graphs';
import { parseConstraints } from '../src/leetcode/constraints';
import { explain } from '../src/llm/explain';
import { DEFAULT_SETTINGS } from '../src/llm/settings';
import type { Heap } from '../src/shared/heap';
import type { MetaParam } from '../src/shared/metadata';
import type { Value } from '../src/shared/trace';
import type { ProbeRunner } from '../src/tracer/probe';
import { runEdgeCases } from '../src/tracer/shrinker';
import { py, runSpecs, trace } from './helpers/tracer';

const runner: ProbeRunner = {
  async run(o) {
    return { ok: true, trace: await runSpecs(o.code, o.methodName, JSON.stringify(o.args), o.recordBudget ?? 0, o.countBudget ?? 300_000), ms: 0 };
  },
};
const NUMS: MetaParam[] = [{ name: 'nums', type: 'integer[]' }];
const KADANE_CONS = parseConstraints(['1 <= nums.length <= 10^5', '-10^4 <= nums[i] <= 10^4'], NUMS);
const BUGGY = py('class Solution:', '    def maxSubArray(self, nums: List[int]) -> int:', '        best = 0', '        cur = 0', '        for x in nums:', '            cur = max(x, cur + x)', '            best = max(best, cur)', '        return best');
const REFERENCE = py('class Solution:', '    def maxSubArray(self, nums: List[int]) -> int:', '        best = nums[0]', '        for i in range(len(nums)):', '            s = 0', '            for j in range(i, len(nums)):', '                s += nums[j]', '                best = max(best, s)', '        return best');

describe('edge cases', () => {
  it('integer arrays: respects min length and value range', () => {
    const cases = edgeCases(NUMS, KADANE_CONS, '[-2,1,-3,4,-1,2,1,-5,4]');
    const names = cases.map((c) => c.name);
    expect(names).not.toContain('empty'); // 1 <= nums.length
    expect(names).toEqual(expect.arrayContaining(['single element', 'all equal', 'sorted ascending', 'all negative', 'minimum values', 'maximum values', 'large (n = 2000)']));
    const min = cases.find((c) => c.name === 'minimum values')!;
    expect(JSON.parse(min.testcase)).toEqual([-10000, -10000, -10000]);
    expect(JSON.parse(cases.find((c) => c.name.startsWith('large'))!.testcase)).toHaveLength(2000);
  });

  it('varies one parameter at a time and names it', () => {
    const params: MetaParam[] = [{ name: 'nums', type: 'integer[]' }, { name: 'target', type: 'integer' }];
    const c = parseConstraints(['2 <= nums.length <= 10^4', '-10^9 <= nums[i] <= 10^9', '-10^9 <= target <= 10^9'], params);
    const cases = edgeCases(params, c, '[2,7,11,15]\n9');
    const t = cases.find((x) => x.name === 'target = minimum (-1000000000)')!;
    expect(t.testcase).toBe('[2,7,11,15]\n-1000000000');
    expect(cases.find((x) => x.name === 'nums: two elements')!.testcase).toBe('[1,2]\n9');
    expect(cases.map((x) => x.name)).not.toContain('nums: single element'); // min length 2
  });

  it('trees, lists, strings, grids and edge lists', () => {
    const tree = edgeCases([{ name: 'root', type: 'TreeNode' }], parseConstraints(['The number of nodes in the tree is in the range [0, 10^4].'], [{ name: 'root', type: 'TreeNode' }]), '[3,9,20]');
    expect(tree.map((c) => c.name)).toEqual(expect.arrayContaining(['empty tree', 'single node', 'left-skewed', 'right-skewed']));
    expect(tree.find((c) => c.name === 'right-skewed')!.testcase).toBe('[1,null,2,null,3,null,4]');
    const s = edgeCases([{ name: 's', type: 'string' }], parseConstraints(['0 <= s.length <= 5 * 10^4'], [{ name: 's', type: 'string' }]), '"abc"');
    expect(s.map((c) => c.name)).toEqual(expect.arrayContaining(['empty string', 'one character', 'all the same character', 'palindrome']));
    const grid = edgeCases([{ name: 'grid', type: 'character[][]' }], parseConstraints(["grid[i][j] is '0' or '1'."], []), '[["1"]]');
    expect(grid.find((c) => c.name === 'all 0')!.testcase).toBe('[["0","0","0"],["0","0","0"],["0","0","0"]]');
    const g = edgeCases(
      [{ name: 'n', type: 'integer' }, { name: 'edges', type: 'integer[][]' }],
      parseConstraints(['1 <= n <= 2000'], [{ name: 'n', type: 'integer' }, { name: 'edges', type: 'integer[][]' }]),
      '5\n[[0,1],[1,2]]',
    );
    expect(g.map((c) => c.name)).toEqual(expect.arrayContaining(['edges: no edges', 'edges: two separate components', 'edges: cycle', 'edges: self-loop']));
  });

  it('finds the all-negative bug in Kadane against the reference', async () => {
    const cases = edgeCases(NUMS, KADANE_CONS, '[-2,1,-3,4,-1,2,1,-5,4]');
    const runs = await runEdgeCases(runner, { code: BUGGY, reference: REFERENCE, meta: { name: 'maxSubArray', params: NUMS }, unordered: false }, cases);
    const failing = runs.filter((r) => r.outcome.kind === 'differs').map((r) => r.name);
    expect(failing).toEqual(expect.arrayContaining(['all negative', 'minimum values']));
    expect(failing).not.toContain('sorted ascending');
    const large = runs.find((r) => r.name.startsWith('large'))!.outcome;
    // The O(n^2) reference can't finish n = 2000 within the budget: skipped as "too slow", not "breaks a rule".
    expect(large).toMatchObject({ kind: 'invalid', cause: 'reference_slow' });
  }, 120_000);
});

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

describe('Explain prompt', () => {
  it('numbers the code, marks the focus step and lists changed variables', async () => {
    const t = await trace(BUGGY, 'maxSubArray', NUMS, '[-3,-2]');
    const focus = { step: t.steps.findIndex((s) => s.line === 3), reason: 'where best got a value I did not expect' };
    const p = buildExplainPrompt({ code: BUGGY, input: '[-3,-2]', output: '0', expected: '-2', expectedSource: 'my brute-force reference', trace: t, focus, problemTitle: 'Maximum Subarray' });
    expect(p).toContain('Problem: Maximum Subarray');
    expect(p).toContain('  3  class Solution:'.replace('  3  class Solution:', '  1  class Solution:'));
    expect(p).toContain('  3          best = 0');
    expect(p).toContain('Expected (my brute-force reference): -2');
    expect(p).toMatch(/>> #\d+ line 3 in maxSubArray\(\): best = 0/);
    expect(p).toMatch(/line 6 in maxSubArray\(\): cur = max\(x, cur \+ x\)\s+\[cur=-3\]|\[x=-3\]/);
    expect(EXPLAIN_SYSTEM).toContain("don't write a full corrected solution");
  });

  it('defaults to the exception step and windows long traces', async () => {
    const code = py('class Solution:', '    def f(self, n: int) -> int:', '        s = 0', '        for i in range(n):', '            s += i', '        return s // (n - n)');
    const t = await trace(code, 'f', [{ name: 'n', type: 'integer' }], '50');
    const f = defaultFocus(t);
    expect(t.steps[f.step]!.event).toBe('exception');
    const w = traceWindow(t, code, f.step);
    expect(w[0]).toMatch(/earlier steps/);
    expect(w.some((l) => l.startsWith('>> ') && l.includes('raises ZeroDivisionError'))).toBe(true);
  });
});

describe('Explain client (official SDK, fake fetch — no network)', () => {
  const sse = (events: [string, unknown][]) =>
    new Response(events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(''), {
      headers: { 'content-type': 'text/event-stream' },
    });
  const message = { id: 'msg_1', type: 'message', role: 'assistant', content: [], model: 'claude-opus-5-5', stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } };

  it('streams text and sends adaptive thinking, effort, and server-side fallbacks', async () => {
    let sent: { body: Record<string, unknown>; headers: Headers } | null = null;
    const fakeFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      sent = { body: JSON.parse(String(init?.body)), headers: new Headers(init?.headers) };
      return sse([
        ['message_start', { type: 'message_start', message }],
        ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'best starts at 0, ' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'so all-negative input returns 0 (line 3).' } }],
        ['content_block_stop', { type: 'content_block_stop', index: 0 }],
        ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 12 } }],
        ['message_stop', { type: 'message_stop' }],
      ]);
    }) as typeof fetch;
    const partials: string[] = [];
    const r = await explain({ ...DEFAULT_SETTINGS, enabled: true, apiKey: 'sk-ant-test' }, 'prompt text', (t) => partials.push(t), { fetch: fakeFetch });
    expect(r).toEqual({ ok: true, text: 'best starts at 0, so all-negative input returns 0 (line 3).', model: 'claude-opus-5-5' });
    expect(partials).toEqual(['best starts at 0, ', 'best starts at 0, so all-negative input returns 0 (line 3).']);
    const req = sent!;
    expect(req.body).toMatchObject({
      model: 'claude-opus-5-5',
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium' },
      fallbacks: 'default',
      stream: true,
      messages: [{ role: 'user', content: 'prompt text' }],
    });
    expect(req.headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
    // Exactly the user's key (this SDK sends it as a Bearer token), never ambient credentials.
    expect(req.headers.get('authorization')).toBe('Bearer sk-ant-test');
  });

  it('maps a rejected key to a clear message', async () => {
    const fakeFetch = (async () =>
      new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
    const r = await explain({ ...DEFAULT_SETTINGS, enabled: true, apiKey: 'bad' }, 'p', () => {}, { fetch: fakeFetch });
    expect(r).toEqual({ ok: false, error: 'The API key was rejected. Check it on the options page.' });
  });

  it('reports a refusal from the whole fallback chain', async () => {
    const fakeFetch = (async () =>
      sse([
        ['message_start', { type: 'message_start', message }],
        ['message_delta', { type: 'message_delta', delta: { stop_reason: 'refusal', stop_sequence: null, stop_details: { type: 'refusal', category: null, explanation: null } }, usage: { output_tokens: 0 } }],
        ['message_stop', { type: 'message_stop' }],
      ])) as typeof fetch;
    const r = await explain({ ...DEFAULT_SETTINGS, enabled: true, apiKey: 'k' }, 'p', () => {}, { fetch: fakeFetch });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('declined');
  });

  it('needs a key', async () => {
    expect(await explain({ ...DEFAULT_SETTINGS }, 'p', () => {})).toEqual({ ok: false, error: 'Add your Claude API key on the options page first.' });
  });
});
