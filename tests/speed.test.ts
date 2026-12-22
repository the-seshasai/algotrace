import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { estimateComplexity, labelFor, verdictFor, type ProbePoint } from '../src/analysis/complexity';
import { heatLevels, hotLines } from '../src/analysis/hotLines';
import { generateCase, sizePlan } from '../src/analysis/inputGen';
import { infiniteLoop, loopHeader, parseState } from '../src/analysis/loops';
import { prettyCall, repeatedSubproblems } from '../src/analysis/repeats';
import { fmtCount, speedFindings } from '../src/analysis/speedSummary';
import { constraintItems, evalNumber, parseConstraints } from '../src/leetcode/constraints';
import { parseTestcase } from '../src/input/parse';
import type { MetaParam } from '../src/shared/metadata';
import { probeSizes, runProbe, type ProbeRunner } from '../src/tracer/probe';
import { fixture, py, root, runSpecs, trace } from './helpers/tracer';

const FX = JSON.parse(readFileSync(join(root, 'tests', 'fixtures', 'constraints.json'), 'utf8')) as Record<
  string,
  { params: [string, string][]; items: string[] }
>;
const paramsOf = (slug: string): MetaParam[] => FX[slug]!.params.map(([name, type]) => ({ name, type }));
const cons = (slug: string) => parseConstraints(FX[slug]!.items, paramsOf(slug));

const nodeRunner: ProbeRunner = {
  async run(o) {
    const t = await runSpecs(o.code, o.methodName, JSON.stringify(o.args), o.recordBudget ?? 0, o.countBudget ?? 2_000_000);
    return { ok: true, trace: t, ms: 0 };
  },
};

describe('constraints', () => {
  it('evaluates LeetCode number forms', () => {
    expect(evalNumber('10^4')).toBe(10_000);
    expect(evalNumber('2 * 10^4')).toBe(20_000);
    expect(evalNumber('-10^9')).toBe(-1e9);
    expect(evalNumber('2^31 - 1')).toBe(2 ** 31 - 1);
    expect(evalNumber('nums.length')).toBeNull();
  });

  it('extracts the Constraints list from problem HTML', () => {
    const html =
      '<p>Example…</p><p><strong>Constraints:</strong></p><ul><li><code>2 &lt;= nums.length &lt;= 10<sup>4</sup></code></li>' +
      '<li><code>-10<sup>9</sup> &lt;= nums[i] &lt;= 10<sup>9</sup></code></li><li><strong>Only one valid answer exists.</strong></li></ul>';
    expect(constraintItems(html)).toEqual(['2 <= nums.length <= 10^4', '-10^9 <= nums[i] <= 10^9', 'Only one valid answer exists.']);
    expect(constraintItems('<p>no constraints</p>')).toEqual([]);
  });

  it.each([
    ['two-sum', { nums: 10_000 }, { nums: [-1e9, 1e9], target: [-1e9, 1e9] }, {}],
    ['4sum', { nums: 200 }, { nums: [-1e9, 1e9], target: [-1e9, 1e9] }, {}],
    ['reverse-linked-list', { head: 5000 }, { head: [-5000, 5000] }, {}],
    ['maximum-depth-of-binary-tree', { root: 10_000 }, { root: [-100, 100] }, {}],
    ['fibonacci-number', {}, { n: [0, 30] }, {}],
    ['longest-substring-without-repeating-characters', { s: 100_000 }, {}, {}],
    ['number-of-islands', { grid: 300 }, {}, {}],
    ['kth-largest-element-in-an-array', { nums: 100_000 }, { k: [1, 100_000], nums: [-10_000, 10_000] }, { k: 'nums' }],
  ])('%s (real constraints)', (slug, sizes, values, boundedBy) => {
    const c = cons(slug);
    expect(c.sizes).toEqual(sizes);
    expect(c.values).toEqual(values);
    expect(c.boundedBy).toEqual(boundedBy);
  });
});

describe('input generator', () => {
  it.each(Object.keys(FX).filter((k) => !k.startsWith('_')))('%s: every pattern parses as valid input', (slug) => {
    const params = paramsOf(slug);
    const c = cons(slug);
    const plan = sizePlan(params, c)!;
    expect(plan).not.toBeNull();
    for (const pattern of ['random', 'sorted', 'reversed', 'equal'] as const) {
      const tc = generateCase(params, c, plan, Math.min(50, plan.maxN), pattern);
      const r = parseTestcase(params, tc);
      expect(r.ok, `${slug} ${pattern}: ${tc.slice(0, 80)}`).toBe(true);
    }
  });

  it('plans sizes from constraints', () => {
    expect(sizePlan(paramsOf('two-sum'), cons('two-sum'))).toMatchObject({ param: 'nums', kind: 'collection', maxN: 10_000, fromConstraints: true });
    expect(sizePlan(paramsOf('fibonacci-number'), cons('fibonacci-number'))).toMatchObject({ param: 'n', kind: 'scalar', maxN: 30 });
    expect(sizePlan(paramsOf('number-of-islands'), cons('number-of-islands'))).toMatchObject({ kind: 'grid', maxN: 90_000 });
  });

  it('respects bounds like k <= nums.length and is deterministic', () => {
    const params = paramsOf('kth-largest-element-in-an-array');
    const c = cons('kth-largest-element-in-an-array');
    const plan = sizePlan(params, c)!;
    const tc = generateCase(params, c, plan, 20, 'random');
    const [nums, k] = tc.split('\n');
    expect(JSON.parse(nums!)).toHaveLength(20);
    expect(Number(k)).toBeGreaterThanOrEqual(1);
    expect(Number(k)).toBeLessThanOrEqual(20);
    expect(generateCase(params, c, plan, 20, 'random')).toBe(tc);
  });

  it('probe sizes: doubling for big limits, evenly spaced for small ones', () => {
    expect(probeSizes(200)).toEqual([8, 16, 32, 64, 128, 200]);
    expect(probeSizes(30)).toEqual([7, 10, 14, 17, 20, 23, 27, 30]);
  });
});

describe('complexity fit (synthetic)', () => {
  const pts = (f: (n: number) => number, ns = [8, 16, 32, 64, 128, 256, 512]): ProbePoint[] =>
    ns.map((n) => ({ n, events: f(n), capped: false }));

  it.each([
    ['O(n)', (n: number) => 5 * n + 10],
    ['O(n log n)', (n: number) => 3 * n * Math.log2(n)],
    ['O(n²)', (n: number) => n * n + 3 * n],
    ['O(n³)', (n: number) => n ** 3 / 2],
    ['O(log n)', (n: number) => 20 * Math.log2(n)],
  ])('%s', (label, f) => {
    expect(estimateComplexity(pts(f), 10_000)!.label).toBe(label);
  });

  it('exponential', () => {
    const e = estimateComplexity(pts((n) => 1.6 ** n, [5, 8, 11, 14, 17, 20]), 30)!;
    expect(e.exponential).toBe(true);
    expect(e.label).toBe('O(2ⁿ)');
  });

  it('projects to the constraint limit and gives a verdict', () => {
    const e = estimateComplexity(pts((n) => n * n), 100_000)!;
    expect(e.projectedAtMax).toBeCloseTo(1e10, -8);
    expect(e.verdict).toBe('too_slow');
    expect(verdictFor(5e6)).toBe('ok');
    expect(verdictFor(5e7)).toBe('risky');
    expect(labelFor(0.95)).toBe('O(n)');
  });

  it('capped runs are not fitted but raise the projection', () => {
    const p: ProbePoint[] = [
      { n: 8, events: 64, capped: false },
      { n: 16, events: 256, capped: false },
      { n: 32, events: 1024, capped: false },
      { n: 64, events: 2_000_000, capped: true },
    ];
    const e = estimateComplexity(p, 64)!;
    expect(e.usedPoints).toBe(3);
    expect(e.projectedAtMax).toBe(2_000_000);
  });

  it('formats counts', () => {
    expect(fmtCount(950)).toBe('950');
    expect(fmtCount(1.2e10)).toBe('1.2×10^10');
    expect(fmtCount(1e8)).toBe('1×10^8');
  });
});

describe('trace-based findings (real harness traces)', () => {
  const INF = py(
    'class Solution:',
    '    def search(self, nums: List[int], target: int) -> int:',
    '        l, r = 0, len(nums) - 1',
    '        while l <= r:',
    '            m = (l + r) // 2',
    '            if nums[m] < target:',
    '                l = m',
    '            elif nums[m] > target:',
    '                r = m',
    '            else:',
    '                return m',
    '        return -1',
  );

  it('loopHeader finds the enclosing while/for', () => {
    expect(loopHeader(INF, 7)).toBe(4);
    expect(loopHeader(INF, 4)).toBe(4);
    expect(loopHeader(INF, 3)).toBeNull();
    expect(parseState('self=Solution#1;l=0;r=10')).toEqual({ self: 'Solution#1', l: '0', r: '10' });
  });

  it('infinite binary search: names the loop and the stuck variables', async () => {
    const t = await trace(INF, 'search', [{ name: 'nums', type: 'integer[]' }, { name: 'target', type: 'integer' }], '[1,3,5,7]\n6', 100, 100_000);
    expect(t.status).toBe('step_limit');
    const loop = infiniteLoop(t, INF)!;
    expect(loop.headerLine).toBe(4);
    expect(loop.conditionVars.map((v) => `${v.name}=${v.value}`)).toEqual(['l=2', 'r=3']);
    const f = speedFindings(t, INF, null);
    expect(f[0]).toMatchObject({ kind: 'loop', severity: 'high', line: 4 });
    expect(f[0]!.title).toContain('while l <= r');
    expect(f[0]!.detail).toContain('Nothing in the loop changes l or r');
  });

  it('an infinite loop hides the meaningless "too fast-growing" complexity line', async () => {
    const t = await trace(INF, 'search', [{ name: 'nums', type: 'integer[]' }, { name: 'target', type: 'integer' }], '[1,3,5,7]\n6', 100, 100_000);
    const capped = estimateComplexity([{ n: 8, events: 2_000_000, capped: true }], 10_000);
    expect(capped?.usedPoints).toBe(0);
    expect(speedFindings(t, INF, capped).map((f) => f.kind)).not.toContain('complexity');
  });

  it('plain fib: repeated subproblems', async () => {
    const t = await trace(fixture('fib.py'), 'fib', [{ name: 'n', type: 'integer' }], '15', 0);
    const rep = repeatedSubproblems(t)!;
    expect(rep.top[0]).toEqual({ call: 'fib(1)', count: 610 });
    expect(rep.redundantShare).toBeGreaterThan(0.9);
    expect(speedFindings(t, fixture('fib.py'), null).find((f) => f.kind === 'repeats')).toMatchObject({ severity: 'high' });
  });

  it('identity-based keys are shown without addresses', () => {
    expect(prettyCall('dfs(TreeNode#7f3a9c, 3)')).toBe('dfs(TreeNode, 3)');
    expect(prettyCall('f(list#7f3a(len=5))')).toBe('f(list(len=5))');
  });

  it('hot lines and heat levels', async () => {
    const code = py('class Solution:', '    def f(self, n: int) -> int:', '        s = 0', '        for i in range(n):', '            for j in range(n):', '                s += 1', '        return s');
    const t = await trace(code, 'f', [{ name: 'n', type: 'integer' }], '30', 0);
    // The inner `for` header runs n+1 times per outer pass (930), one more than its body (900).
    expect(hotLines(t, 2)).toMatchObject([{ line: 5, count: 930 }, { line: 6, count: 900 }]);
    const heat = heatLevels(t);
    expect(heat.get(5)).toBe(5);
    expect(heat.get(3)).toBe(1);
  });
});

describe('probe end to end (real harness)', () => {
  const run = (code: string, slug: string, method: string) =>
    runProbe(nodeRunner, { code, meta: { name: method, params: paramsOf(slug) }, constraints: cons(slug), perRunBudget: 300_000, totalMs: 60_000 });

  it('brute-force two sum is O(n²) and too slow at n = 10^4', async () => {
    const code = py(
      'class Solution:',
      '    def twoSum(self, nums: List[int], target: int) -> List[int]:',
      '        for i in range(len(nums)):',
      '            for j in range(i + 1, len(nums)):',
      '                if nums[i] + nums[j] == target:',
      '                    return [i, j]',
      '        return []',
    );
    const r = await run(code, 'two-sum', 'twoSum');
    const e = estimateComplexity(r.points, r.plan!.maxN)!;
    expect(e.label).toBe('O(n²)');
    expect(e.verdict).not.toBe('ok');
  }, 120_000);

  it('hash-map two sum is O(n) and fine', async () => {
    const code = py(
      'class Solution:',
      '    def twoSum(self, nums: List[int], target: int) -> List[int]:',
      '        seen = {}',
      '        for i, x in enumerate(nums):',
      '            if target - x in seen:',
      '                return [seen[target - x], i]',
      '            seen[x] = i',
      '        return []',
    );
    const r = await run(code, 'two-sum', 'twoSum');
    const e = estimateComplexity(r.points, r.plan!.maxN)!;
    expect(e.label).toBe('O(n)');
    expect(e.verdict).toBe('ok');
  }, 120_000);

  it('plain recursive fib is exponential, yet fine for n <= 30', async () => {
    const r = await run(fixture('fib.py'), 'fibonacci-number', 'fib');
    const e = estimateComplexity(r.points, r.plan!.maxN)!;
    expect(e.label).toBe('O(2ⁿ)');
    // fib(30) ≈ 1.35M calls × 4 lines ≈ 5.4M line runs: LeetCode accepts it.
    expect(e.projectedAtMax).toBeGreaterThan(4e6);
    expect(e.projectedAtMax).toBeLessThan(7e6);
    expect(e.verdict).toBe('ok');
  }, 120_000);

  it('reports when generated inputs break the solution', async () => {
    const code = py('class Solution:', '    def twoSum(self, nums: List[int], target: int) -> List[int]:', '        raise ValueError("needs sorted input")');
    const r = await run(code, 'two-sum', 'twoSum');
    expect(r.stopped).toBe('invalid_inputs');
    expect(r.errors[0]).toContain('ValueError');
  }, 120_000);
});
