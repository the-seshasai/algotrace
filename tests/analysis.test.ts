import { beforeAll, describe, expect, it } from 'vitest';
import { classify } from '../src/analysis/classify';
import { changedSlots, diffSteps } from '../src/analysis/diff';
import { indexPointers, indexUsage, looksLikeIndexName, nodeLabels } from '../src/analysis/pointers';
import { buildRecursionTree, repeatedCalls } from '../src/analysis/recursion';
import type { Heap } from '../src/shared/heap';
import type { Trace, Value } from '../src/shared/trace';
import { layoutCallTree, repeatSubtrees } from '../src/ui/layout/callTreeLayout';
import { callCard, cardWidth, singleFunction } from '../src/ui/layout/callCards';
import { cycleEntry, layoutLinkedLists } from '../src/ui/layout/listLayout';
import { layoutTrees, treeRoots } from '../src/ui/layout/treeLayout';
import { frameLocals } from '../src/ui/locals';
import { fixture, py, trace } from './helpers/tracer';

const int = (v: number): Value => ({ t: 'int', v });
const ref = (r: string): Value => ({ ref: r });

describe('classify', () => {
  const heap: Heap = {
    a: { t: 'list', items: [int(1), int(2)] },
    m: { t: 'list', items: [ref('a'), ref('a')] },
    d: { t: 'dict', entries: [[int(1), int(2)]] },
    s: { t: 'set', items: [int(1)] },
    q: { t: 'deque', items: [int(1)] },
    ln: { t: 'ListNode', fields: { val: int(1), next: { t: 'none', v: null } } },
    tn: { t: 'TreeNode', fields: { val: int(1), left: { t: 'none', v: null }, right: { t: 'none', v: null } } },
    big: { t: 'truncated', size: 500 },
    e: { t: 'list', items: [] },
  };
  it.each([
    [int(3), 'scalar'],
    [{ t: 'str', v: 'abc' } as Value, 'string'],
    [ref('a'), 'array'],
    [ref('e'), 'array'],
    [ref('m'), 'matrix'],
    [ref('d'), 'dict'],
    [ref('s'), 'set'],
    [ref('q'), 'deque'],
    [ref('ln'), 'linkedlist'],
    [ref('tn'), 'tree'],
    [ref('big'), 'truncated'],
  ])('%j -> %s', (v, kind) => expect(classify(v, heap)).toBe(kind));
});

describe('pointers', () => {
  it('recognises pointer-like names', () => {
    for (const n of ['i', 'j', 'l', 'r', 'lo', 'hi', 'mid', 'left', 'right', 'slow', 'fast', 'i2', 'start'])
      expect(looksLikeIndexName(n)).toBe(true);
    for (const n of ['n', 'total', 'count', 'x']) expect(looksLikeIndexName(n)).toBe(false);
  });

  it('attaches index pointers to the longest array they fit, allowing one-past-end', () => {
    const heap: Heap = {
      nums: { t: 'list', items: [int(1), int(2), int(3), int(4), int(5)] },
      trip: { t: 'list', items: [int(1), int(2), int(3)] },
    };
    const p = indexPointers({ nums: ref('nums'), trip: ref('trip'), i: int(1), r: int(5), x: int(2), j: int(-1) }, heap);
    expect(p.get('nums')).toEqual([{ name: 'i', index: 1 }, { name: 'r', index: 5 }]);
    expect(p.has('trip')).toBe(false);
  });

  it('reads index variables from how the code subscripts', () => {
    const u = indexUsage(`
class Solution:
    def moveZeroes(self, nums, s):
        write = 0  # nums[fake] in a comment
        note = "s[fake2]"
        for read in range(len(nums)):
            if nums[read] != 0:
                nums[write], nums[read] = nums[read], nums[write]
                write += 1
        for pos, ch in enumerate(s):
            pass
        best = s[a + 1:b]
        x = grid[row][col] + self.dp[n] + nums[nums[q]]
`);
    expect([...(u.get('write') ?? [])]).toEqual(['nums']);
    expect([...(u.get('read') ?? [])]).toEqual(['nums']);
    expect([...(u.get('pos') ?? [])]).toEqual(['s']);
    expect([...(u.get('a') ?? [])]).toEqual(['s']);
    expect([...(u.get('b') ?? [])]).toEqual(['s']);
    expect([...(u.get('row') ?? [])]).toEqual(['grid']);
    expect(u.has('col')).toBe(false); // indexes a row of grid, not grid
    expect([...(u.get('n') ?? [])]).toEqual(['self.dp']);
    expect([...(u.get('q') ?? [])]).toEqual(['nums']);
    expect(u.has('fake')).toBe(false);
    expect(u.has('fake2')).toBe(false);
    expect(u.has('len')).toBe(false);
  });

  it('draws any variable the code indexes with, under the array it indexes', () => {
    const heap: Heap = {
      nums: { t: 'list', items: [int(0), int(1), int(0), int(3)] },
      out: { t: 'list', items: [int(0), int(0), int(0), int(0), int(0), int(0)] },
    };
    const locals = { nums: ref('nums'), out: ref('out'), write: int(2), count: int(3), i: int(1) };
    // Without code: only the pointer-like name `i` gets an arrow, under the longest list.
    expect(indexPointers(locals, heap).get('out')).toEqual([{ name: 'i', index: 1 }]);
    // With code: `write` indexes nums; `count` is never a subscript, so it gets none.
    const u = indexUsage('nums[write] = nums[i]\nout[i] = 1\n');
    const p = indexPointers(locals, heap, u);
    expect(p.get('nums')).toEqual([{ name: 'write', index: 2 }, { name: 'i', index: 1 }]);
    expect(p.get('out')).toEqual([{ name: 'i', index: 1 }]);
  });

  it('skips an index that is out of range for the array it indexes', () => {
    const heap: Heap = { nums: { t: 'list', items: [int(1), int(2)] } };
    const p = indexPointers({ nums: ref('nums'), k: int(7) }, heap, indexUsage('nums[k]'));
    expect(p.has('nums')).toBe(false);
  });

  it('attaches to strings', () => {
    const p = indexPointers({ s: { t: 'str', v: 'racecar' }, l: int(0), r: int(6) }, {});
    expect(p.get('s')?.map((x) => x.name)).toEqual(['l', 'r']);
  });

  it('labels nodes by the locals pointing at them', () => {
    const heap: Heap = { n1: { t: 'ListNode', fields: { val: int(1), next: { t: 'none', v: null } } } };
    const labels = nodeLabels({ head: ref('n1'), cur: ref('n1'), k: int(3) }, heap);
    expect(labels.get('n1')).toEqual(['head', 'cur']);
  });
});

describe('frameLocals', () => {
  it('hides an empty Solution self and flattens self fields', () => {
    const heap: Heap = { s: { t: 'Solution', fields: {} }, s2: { t: 'Solution', fields: { memo: ref('d') } } };
    expect(frameLocals({ self: ref('s'), n: int(1) }, heap)).toEqual({ n: int(1) });
    expect(frameLocals({ self: ref('s2'), n: int(1) }, heap)).toEqual({ 'self.memo': ref('d'), n: int(1) });
    // Design classes too, but not nodes.
    const h2: Heap = { c: { t: 'LRUCache', fields: { cap: int(2), d: ref('d') } }, nd: { t: 'ListNode', fields: { val: int(1) } } };
    expect(frameLocals({ self: ref('c'), key: int(2) }, h2)).toEqual({ 'self.cap': int(2), 'self.d': ref('d'), key: int(2) });
    expect(frameLocals({ self: ref('nd') }, h2)).toEqual({ self: ref('nd') });
  });
});

describe('with real traces', () => {
  let reverse: Trace;
  let fib: Trace;
  let depth: Trace;
  let threeSum: Trace;
  beforeAll(async () => {
    reverse = await trace(fixture('reverse_list.py'), 'reverseList', [{ name: 'head', type: 'ListNode' }], '[1,2,3,4,5]');
    fib = await trace(fixture('fib.py'), 'fib', [{ name: 'n', type: 'integer' }], '5');
    depth = await trace(fixture('max_depth.py'), 'maxDepth', [{ name: 'root', type: 'TreeNode' }], '[3,9,20,null,null,15,7]');
    threeSum = await trace(fixture('three_sum.py'), 'threeSum', [{ name: 'nums', type: 'integer[]' }], '[-1,0,1,2,-1,-4]');
  });

  it('diff: flags the changed locals and the node whose next was rewired', () => {
    // Find the step right after `cur.next = prev` ran for the first time.
    const idx = reverse.steps.findIndex((s, i) => i > 0 && reverse.steps[i - 1]!.line === 7 && s.line === 8);
    const d = diffSteps(reverse.steps[idx - 1], reverse.steps[idx]!);
    expect(d.changedRefs.size).toBe(1);
    const node = [...d.changedRefs][0]!;
    expect(changedSlots(reverse.steps[idx - 1]!.heap[node], reverse.steps[idx]!.heap[node]!)).toEqual(new Set(['next']));
    // a brand-new call frame is not "changed"
    expect(diffSteps(undefined, reverse.steps[0]!).changedLocals.size).toBe(0);
  });

  it('diff: a line that assigns a local flags exactly that local', () => {
    const idx = reverse.steps.findIndex((s, i) => i > 0 && reverse.steps[i - 1]!.line === 3);
    expect(diffSteps(reverse.steps[idx - 1], reverse.steps[idx]!).changedLocals).toEqual(new Set(['prev']));
  });

  it('listLayout: reversing keeps all nodes in one row at fixed columns', () => {
    const slots = layoutLinkedLists(reverse.steps);
    const cols = [...slots.values()].map((s) => `${s.row}:${s.col}`).sort();
    expect(cols).toEqual(['0:0', '0:1', '0:2', '0:3', '0:4']);
    const head = (reverse.steps[0]!.stack[0]!.locals.head as { ref: string }).ref;
    expect(slots.get(head)).toEqual({ row: 0, col: 0 });
  });

  it('listLayout: nodes created later go into one shared row, in creation order', async () => {
    const code = py(
      'class Solution:',
      '    def build(self, n: int) -> Optional[ListNode]:',
      '        dummy = ListNode(0)',
      '        tail = dummy',
      '        for i in range(n):',
      '            tail.next = ListNode(i + 1)',
      '            tail = tail.next',
      '        return dummy.next',
    );
    const t = await trace(code, 'build', [{ name: 'n', type: 'integer' }], '3');
    const slots = [...layoutLinkedLists(t.steps).values()];
    expect(slots).toHaveLength(4);
    expect(new Set(slots.map((s) => s.row)).size).toBe(1);
    expect(slots.map((s) => s.col).sort()).toEqual([0, 1, 2, 3]);
  });

  it('listLayout + cycleEntry: a cycle stays on one row and is detected', async () => {
    const code = py(
      'class Solution:',
      '    def loop(self, head: Optional[ListNode]) -> bool:',
      '        tail = head',
      '        while tail.next:',
      '            tail = tail.next',
      '        tail.next = head.next',
      '        slow = fast = head',
      '        while fast and fast.next:',
      '            slow, fast = slow.next, fast.next.next',
      '            if slow is fast:',
      '                return True',
      '        return False',
    );
    const t = await trace(code, 'loop', [{ name: 'head', type: 'ListNode' }], '[3,2,0,-4]');
    expect(t.result).toEqual({ t: 'bool', v: true });
    const last = t.steps.at(-1)!;
    const head = (last.stack[0]!.locals.head as { ref: string }).ref;
    const second = (last.heap[head] as { fields: Record<string, Value> }).fields.next as { ref: string };
    expect(cycleEntry(head, last.heap)).toBe(second.ref);
    const slots = layoutLinkedLists(t.steps);
    expect(new Set([...slots.values()].map((s) => s.row))).toEqual(new Set([0]));
  });

  it('treeLayout: in-order columns and depth', () => {
    const heap = depth.steps[0]!.heap;
    const roots = treeRoots(heap);
    expect(roots).toHaveLength(1);
    const lay = layoutTrees(heap);
    const byVal = new Map(
      [...lay.pos.entries()].map(([r, p]) => [((heap[r] as unknown as { fields: { val: { v: number } } }).fields.val.v), p]),
    );
    expect(byVal.get(9)).toEqual({ x: 0, y: 1 });
    expect(byVal.get(3)).toEqual({ x: 1, y: 0 });
    expect(byVal.get(15)).toEqual({ x: 2, y: 2 });
    expect(byVal.get(20)).toEqual({ x: 3, y: 1 });
    expect(byVal.get(7)).toEqual({ x: 4, y: 2 });
    expect(lay.edges).toHaveLength(4);
    expect(lay.depth).toBe(2);
    expect(depth.result).toEqual({ t: 'int', v: 3 });
  });

  it('recursion: fib(5) has 15 calls and repeated subproblems', () => {
    const tree = buildRecursionTree(fib.steps);
    expect(tree.nodes.size).toBe(15);
    expect(tree.roots).toHaveLength(1);
    expect(tree.keyCounts.get('fib(2)')).toBe(3);
    expect(tree.keyCounts.get('fib(5)')).toBe(1);
    expect(repeatedCalls(tree)[0]).toEqual({ key: 'fib(1)', count: 5 });
    const root = tree.nodes.get(tree.roots[0]!)!;
    expect(root.children).toHaveLength(2);
    expect(root.returnValue?.value).toEqual({ t: 'int', v: 5 });
    expect(root.returnStep).toBe(fib.steps.length - 1);
  });

  it('recursion: tree nodes as arguments are keyed by identity, not value', () => {
    const tree = buildRecursionTree(depth.steps);
    // 5 real nodes + 6 None children = 11 calls; only maxDepth(None) repeats.
    expect(tree.nodes.size).toBe(11);
    expect(repeatedCalls(tree)).toEqual([{ key: 'maxDepth(null)', count: 6 }]);
  });

  it('callTreeLayout: parents centred over children, no overlaps, folding and the node cap', () => {
    const tree = buildRecursionTree(fib.steps);
    const opts = { cardWidth: (id: number) => 60 + (id % 3) * 20, cardHeight: 40, gapX: 10 };
    const lay = layoutCallTree(tree, opts);
    const centre = (id: number) => lay.pos.get(id)!.x + lay.pos.get(id)!.w / 2;
    for (const n of tree.nodes.values()) {
      if (n.children.length === 0) continue;
      const xs = n.children.map(centre);
      expect(centre(n.frameId)).toBeCloseTo((xs[0]! + xs.at(-1)!) / 2);
    }
    // Cards on the same level never overlap.
    const levels = new Map<number, { x: number; w: number }[]>();
    for (const p of lay.pos.values()) levels.set(p.y, [...(levels.get(p.y) ?? []), p]);
    for (const row of levels.values()) {
      row.sort((a, b) => a.x - b.x);
      for (let i = 1; i < row.length; i++) expect(row[i]!.x).toBeGreaterThanOrEqual(row[i - 1]!.x + row[i - 1]!.w + 10 - 1e-9);
    }
    expect(lay.shown).toBe(15); // fib(5) makes 15 calls
    expect(layoutCallTree(tree, { ...opts, maxNodes: 5 }).hidden).toBe(10);
    // Folding the root's first child hides its subtree (fib(4): 8 calls below it).
    const root = tree.roots[0]!;
    const first = tree.nodes.get(root)!.children[0]!;
    const folded = layoutCallTree(tree, { ...opts, collapsed: new Set([first]) });
    expect(folded.folded.get(first)).toBe(8);
    expect(folded.shown).toBe(7);
    // Subtrees that repeat an earlier call: fib(3) once, fib(2) twice (leaves aren't listed).
    expect(repeatSubtrees(tree).size).toBe(3);
  });

  it('callCards: arguments wrap instead of being cut', () => {
    const tree = buildRecursionTree(fib.steps);
    const n = tree.nodes.get(tree.roots[0]!)!;
    expect(singleFunction(tree)).toBe('fib');
    expect(callCard(n, false).lines).toEqual(['n = 5']);
    expect(callCard(n, true).lines).toEqual(['fib()', 'n = 5']);
    const long = { ...n, args: ['alpha', 'beta', 'gamma', 'delta', 'eps'].map((name) => ({ name, value: { t: 'str', v: 'x'.repeat(12) } as Value, heap: {} })) };
    const c = callCard(long, false);
    expect(c.lines).toHaveLength(4);
    expect(c.lines.at(-1)).toBe('+2 more');
    expect(c.full).toContain('eps=');
    expect(cardWidth(['n = 5'], '→ 5')).toBe(64);
  });

  it('3Sum: i/l/r attach to nums, and res is a matrix', () => {
    expect(threeSum.result && classify(threeSum.result, threeSum.resultHeap!)).toBe('matrix');
    const s = threeSum.steps.find((st) => st.line === 10)!;
    const p = indexPointers(s.stack[0]!.locals, s.heap);
    expect(p.get('nums')?.map((x) => x.name).sort()).toEqual(['i', 'l', 'r']);
  });

  it('deque is recorded as its own type (contract v2)', async () => {
    const code = py(
      'class Solution:',
      '    def f(self, n: int) -> int:',
      '        q = deque([1, 2])',
      '        q.appendleft(0)',
      '        return len(q)',
    );
    const t = await trace(code, 'f', [{ name: 'n', type: 'integer' }], '1');
    const last = t.steps.at(-1)!;
    const q = last.stack[0]!.locals.q as { ref: string };
    expect(last.heap[q.ref]).toEqual({ t: 'deque', items: [int(0), int(1), int(2)] });
    expect(t.version).toBe(3);
  });
});
