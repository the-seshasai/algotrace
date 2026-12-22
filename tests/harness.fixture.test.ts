// Runs the real harness.py inside the npm Pyodide (Node build) and checks the Trace shape.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPyodide } from 'pyodide';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseTestcase } from '../src/input/parse';
import type { MetaParam } from '../src/shared/metadata';
import { isRef, type Trace, type Value } from '../src/shared/trace';
import { toLeetCode } from '../src/ui/format';

const root = join(__dirname, '..');
const fixture = (f: string) => readFileSync(join(root, 'tests', 'fixtures', f), 'utf8');

type Run = (code: string, method: string, args: string, rb: number, cb: number) => string;
let runHarness: Run;

beforeAll(async () => {
  const py = await loadPyodide({ stdout: () => {}, stderr: () => {} });
  py.runPython(readFileSync(join(root, 'src', 'tracer', 'harness.py'), 'utf8'));
  runHarness = py.globals.get('run') as Run;
});

function trace(code: string, method: string, params: MetaParam[], input: string, rb = 50_000, cb = 5_000_000): Trace {
  const args = parseTestcase(params, input);
  if (!args.ok) throw new Error(args.error);
  return JSON.parse(runHarness(code, method, JSON.stringify(args.value), rb, cb)) as Trace;
}

function allRefsResolve(heap: Record<string, unknown>, values: Value[]): boolean {
  return values.every((v) => !isRef(v) || v.ref in heap);
}

describe('harness: Two Sum', () => {
  const params = [
    { name: 'nums', type: 'integer[]' },
    { name: 'target', type: 'integer' },
  ];
  let t: Trace;
  beforeAll(() => {
    t = trace(fixture('two_sum.py'), 'twoSum', params, '[2,7,11,15]\n9');
  });

  it('has the version-1 contract fields', () => {
    expect(t.version).toBe(1);
    expect(t.language).toBe('python');
    expect(t.status).toBe('ok');
    expect(Array.isArray(t.steps)).toBe(true);
    expect(typeof t.totalLineEvents).toBe('number');
    expect(typeof t.lineCounts).toBe('object');
    expect(typeof t.callCounts).toBe('object');
  });

  it('returns [0,1]', () => {
    expect(t.result && toLeetCode(t.result, t.resultHeap ?? {})).toBe('[0,1]');
  });

  it('starts with a call and ends with a return, steps numbered in order', () => {
    expect(t.steps[0]?.event).toBe('call');
    expect(t.steps.at(-1)?.event).toBe('return');
    t.steps.forEach((s, i) => expect(s.i).toBe(i));
  });

  it('only traces <solution> lines (1..8) and only the user method', () => {
    for (const s of t.steps) {
      expect(s.line).toBeGreaterThanOrEqual(1);
      expect(s.line).toBeLessThanOrEqual(8);
      expect(s.func).toBe('twoSum');
      expect(s.depth).toBe(1);
      expect(s.stack).toHaveLength(1);
    }
  });

  it('lineCounts add up to totalLineEvents', () => {
    const sum = Object.values(t.lineCounts).reduce((a, b) => a + b, 0);
    expect(sum).toBe(t.totalLineEvents);
    expect(t.callCounts).toEqual({ 'twoSum([2, 7, 11, 15], 9)': 1 });
  });

  it('every ref in locals resolves in the step heap', () => {
    for (const s of t.steps) {
      for (const f of s.stack) expect(allRefsResolve(s.heap, Object.values(f.locals))).toBe(true);
    }
  });

  it('shows the seen dict growing', () => {
    const last = t.steps.at(-1)!;
    const seen = last.stack[0]!.locals.seen!;
    expect(isRef(seen)).toBe(true);
    const obj = last.heap[(seen as { ref: string }).ref];
    expect(obj).toEqual({ t: 'dict', entries: [[{ t: 'int', v: 2 }, { t: 'int', v: 0 }]] });
  });
});

describe('harness: Reverse Linked List', () => {
  const params = [{ name: 'head', type: 'ListNode' }];
  it('reverses [1,2,3,4,5] and keeps node identity across steps', () => {
    const t = trace(fixture('reverse_list.py'), 'reverseList', params, '[1,2,3,4,5]');
    expect(t.status).toBe('ok');
    expect(toLeetCode(t.result!, t.resultHeap!)).toBe('[5,4,3,2,1]');
    const first = t.steps[0]!.stack[0]!.locals.head as { ref: string };
    const last = t.steps.at(-1)!.stack[0]!.locals.head as { ref: string };
    expect(first.ref).toBe(last.ref); // same object: id() based refs
    expect(t.steps[0]!.heap[first.ref]).toMatchObject({ t: 'ListNode' });
  });
  it('handles an empty list', () => {
    const t = trace(fixture('reverse_list.py'), 'reverseList', params, '[]');
    expect(t.status).toBe('ok');
    expect(t.result).toEqual({ t: 'none', v: null });
  });
});

describe('harness: budgets, errors, recursion', () => {
  const intParam = [{ name: 'n', type: 'integer' }];

  it('stops an infinite loop with step_limit and reports a repeating loop state', () => {
    const code = [
      'class Solution:',
      '    def f(self, n: int) -> int:',
      '        l, r = 0, n',
      '        while l < r:',
      '            m = (l + r) // 2',
      '        return l',
    ].join('\n');
    const t = trace(code, 'f', intParam, '10', 100, 20_000);
    expect(t.status).toBe('step_limit');
    expect(t.steps).toHaveLength(100); // recordBudget
    expect(t.totalLineEvents).toBe(20_001); // counting continued past recording
    expect(t.loopStateRepeats?.[0]?.line).toBeGreaterThanOrEqual(4);
  });

  it('reports user exceptions with a traceback of user lines only', () => {
    const code = 'class Solution:\n    def f(self, n: int) -> int:\n        return n // 0\n';
    const t = trace(code, 'f', intParam, '3');
    expect(t.status).toBe('exception');
    expect(t.error).toContain('ZeroDivisionError');
    expect(t.error).toContain('line 3');
    expect(t.steps.some((s) => s.event === 'exception')).toBe(true);
  });

  it('reports syntax errors', () => {
    const t = trace('class Solution:\n    def f(self, n):\n        return (\n', 'f', intParam, '3');
    expect(t.status).toBe('exception');
    expect(t.error).toContain('SyntaxError');
  });

  it('counts repeated recursive calls (plain fibonacci)', () => {
    const code = [
      'class Solution:',
      '    def fib(self, n: int) -> int:',
      '        if n < 2:',
      '            return n',
      '        return self.fib(n - 1) + self.fib(n - 2)',
    ].join('\n');
    const t = trace(code, 'fib', intParam, '6');
    expect(t.status).toBe('ok');
    expect(t.result).toEqual({ t: 'int', v: 8 });
    expect(t.callCounts['fib(2)']).toBe(5);
    expect(Math.max(...t.steps.map((s) => s.depth))).toBe(6);
  });

  it('encodes inf and captures print output', () => {
    const code = "class Solution:\n    def f(self, n: int) -> float:\n        best = float('inf')\n        print('n is', n)\n        return best\n";
    const t = trace(code, 'f', intParam, '4');
    expect(t.result).toEqual({ t: 'float', v: 'inf' });
    expect(t.steps.map((s) => s.stdout).filter(Boolean)).toEqual(['n is 4\n']);
  });

  it('builds TreeNode input', () => {
    const code = [
      'class Solution:',
      '    def maxDepth(self, root: Optional[TreeNode]) -> int:',
      '        if not root:',
      '            return 0',
      '        return 1 + max(self.maxDepth(root.left), self.maxDepth(root.right))',
    ].join('\n');
    const t = trace(code, 'maxDepth', [{ name: 'root', type: 'TreeNode' }], '[3,9,20,null,null,15,7]');
    expect(t.result).toEqual({ t: 'int', v: 3 });
  });

  it('truncates containers over 200 items', () => {
    const code = 'class Solution:\n    def f(self, nums: List[int]) -> int:\n        return len(nums)\n';
    const big = `[${Array.from({ length: 300 }, (_, i) => i).join(',')}]`;
    const t = trace(code, 'f', [{ name: 'nums', type: 'integer[]' }], big);
    const ref = (t.steps[0]!.stack[0]!.locals.nums as { ref: string }).ref;
    expect(t.steps[0]!.heap[ref]).toEqual({ t: 'truncated', size: 300 });
  });
});
