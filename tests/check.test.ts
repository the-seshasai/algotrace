import { describe, expect, it } from 'vitest';
import { evaluateMarker, firstMismatch, lastWrite, type Marker } from '../src/analysis/markers';
import { inputSize, shrinkCandidates } from '../src/analysis/shrink';
import { parsePyLiteral, plainEqual, showPlain, toPlain } from '../src/analysis/values';
import { parseConstraints } from '../src/leetcode/constraints';
import { describesAnyOrder } from '../src/leetcode/examples';
import type { Heap } from '../src/shared/heap';
import type { MetaParam } from '../src/shared/metadata';
import type { ProbeRunner } from '../src/tracer/probe';
import { judgeOnce, shrinkInput } from '../src/tracer/shrinker';
import { checkLast, py, runSpecs, trace } from './helpers/tracer';

const runner: ProbeRunner = {
  async run(o) {
    return { ok: true, trace: await runSpecs(o.code, o.methodName, JSON.stringify(o.args), o.recordBudget ?? 0, o.countBudget ?? 300_000), ms: 0 };
  },
};

// Kadane's with a classic bug: best starts at 0, so all-negative arrays return 0.
const BUGGY = py(
  'class Solution:',
  '    def maxSubArray(self, nums: List[int]) -> int:',
  '        best = 0',
  '        cur = 0',
  '        for x in nums:',
  '            cur = max(x, cur + x)',
  '            best = max(best, cur)',
  '        return best',
);
const REFERENCE = py(
  'class Solution:',
  '    def maxSubArray(self, nums: List[int]) -> int:',
  '        best = nums[0]',
  '        for i in range(len(nums)):',
  '            s = 0',
  '            for j in range(i, len(nums)):',
  '                s += nums[j]',
  '                best = max(best, s)',
  '        return best',
);
const PARAMS: MetaParam[] = [{ name: 'nums', type: 'integer[]' }];
const META = { name: 'maxSubArray', params: PARAMS };
// Real constraints of 53. Maximum Subarray.
const CONS = parseConstraints(['1 <= nums.length <= 10^5', '-10^4 <= nums[i] <= 10^4'], PARAMS);

describe('values', () => {
  it('parses Python literals', () => {
    expect(parsePyLiteral('5')).toBe(5);
    expect(parsePyLiteral('-2.5')).toBe(-2.5);
    expect(parsePyLiteral("'ab'")).toBe('ab');
    expect(parsePyLiteral('"a\\"b"')).toBe('a"b');
    expect(parsePyLiteral('[1, (2, 3), None, True]')).toEqual([1, [2, 3], null, true]);
    expect(parsePyLiteral('{3, 1, 2}')).toEqual({ $set: [1, 2, 3] });
    expect(parsePyLiteral("{'b': 2, 'a': 1}")).toEqual({ $dict: [['a', 1], ['b', 2]] });
    expect(parsePyLiteral('{}')).toEqual({ $dict: [] });
    expect(parsePyLiteral("float('-inf')")).toEqual({ $float: '-inf' });
    expect(() => parsePyLiteral('[1, 2')).toThrow(/Expected/);
    expect(() => parsePyLiteral('foo')).toThrow(/Not a Python value/);
  });

  it('turns trace values into comparable values', () => {
    const heap: Heap = {
      l: { t: 'list', items: [{ t: 'int', v: 1 }, { ref: 's' }] },
      s: { t: 'set', items: [{ t: 'int', v: 3 }, { t: 'int', v: 2 }] },
      d: { t: 'dict', entries: [[{ t: 'str', v: 'b' }, { t: 'int', v: 2 }], [{ t: 'str', v: 'a' }, { t: 'int', v: 1 }]] },
      n1: { t: 'ListNode', fields: { val: { t: 'int', v: 1 }, next: { ref: 'n2' } } },
      n2: { t: 'ListNode', fields: { val: { t: 'int', v: 2 }, next: { t: 'none', v: null } } },
    };
    expect(toPlain({ ref: 'l' }, heap)).toEqual([1, { $set: [2, 3] }]);
    expect(toPlain({ ref: 'd' }, heap)).toEqual(parsePyLiteral("{'a': 1, 'b': 2}"));
    expect(toPlain({ ref: 'n1' }, heap)).toEqual([1, 2]);
    expect(showPlain(toPlain({ ref: 'd' }, heap))).toBe('{"a": 1, "b": 2}');
  });

  it('compares exactly, unordered, and with float tolerance', () => {
    expect(plainEqual([[1, 2], [3]], [[3], [1, 2]])).toBe(false);
    expect(plainEqual([[1, 2], [3]], [[3], [2, 1]], { unordered: true })).toBe(true);
    expect(plainEqual(0.1 + 0.2, 0.3)).toBe(true);
    expect(plainEqual(1, 2)).toBe(false);
  });

  it('detects "in any order" in descriptions', () => {
    expect(describesAnyOrder('<p>You may return the answer in <strong>any order</strong>.</p>')).toBe(true);
    expect(describesAnyOrder('<p>Return the sum.</p>')).toBe(false);
  });
});

describe('shrink candidates', () => {
  it('removes chunks (halves first) but keeps the minimum length', () => {
    const cands = [...shrinkCandidates(PARAMS, ['[1,2,3,4]'], CONS)].map((c) => c[0]);
    expect(cands.slice(0, 2)).toEqual(['[3,4]', '[1,2]']);
    expect(cands).toContain('[1,2,4]');
    expect(cands).not.toContain('[]'); // 1 <= nums.length
  });

  it('then simplifies numbers toward 0 within the value range', () => {
    const cands = [...shrinkCandidates(PARAMS, ['[-9]'], CONS)].map((c) => c[0]);
    expect(cands).toEqual(['[0]', '[-4]', '[-8]']);
  });

  it('handles strings, grids and scalars', () => {
    const p: MetaParam[] = [{ name: 'grid', type: 'character[][]' }, { name: 'k', type: 'integer' }];
    const c = parseConstraints(['1 <= m, n <= 300', 'm == grid.length', 'n == grid[i].length'], p);
    const cands = [...shrinkCandidates(p, ['[["1","0"],["0","1"]]', '4'], c)];
    expect(cands.map((x) => x[0])).toContain('[["1","0"]]'); // a row removed
    expect(cands.map((x) => x[0])).toContain('[["1"],["0"]]'); // a column removed
    expect(cands.map((x) => x[1])).toContain('0');
    const s = [...shrinkCandidates([{ name: 's', type: 'string' }], ['"bca"'], parseConstraints([], []))].map((x) => x[0]);
    expect(s).toContain('"ca"');
    expect(s).toContain('"aca"');
    expect(inputSize(['[[1,2],[3]]', '5'])).toBe(4);
  });
});

describe('compare and shrink against a reference (real harness)', () => {
  it('compare: differs on all-negative input, same otherwise', async () => {
    const j = { code: BUGGY, reference: REFERENCE, meta: META, unordered: false };
    expect(await judgeOnce(runner, j, '[-3,-7,-2,-9]')).toEqual({ kind: 'differs', user: 0, ref: -2 });
    expect(await judgeOnce(runner, j, '[-2,1,-3,4,-1,2,1,-5,4]')).toEqual({ kind: 'same', user: 6 });
  });

  it('shrinks [-3,-7,-2,-9,-4,-8] down to [-1]', async () => {
    const r = await shrinkInput(runner, { code: BUGGY, reference: REFERENCE, meta: META, unordered: false, constraints: CONS, input: '[-3,-7,-2,-9,-4,-8]' });
    expect(r.start.kind).toBe('differs');
    expect(r.stopped).toBe('minimal');
    expect(r.best).toBe('[-1]');
    expect(r.bestOutcome).toEqual({ kind: 'differs', user: 0, ref: -1 });
  }, 60_000);

  it('rejects candidates the reference can\'t handle (likely breaking a problem rule)', async () => {
    // A reference that requires at least 3 numbers: shrinking must stop at length 3.
    const picky = REFERENCE.replace('        best = nums[0]', '        assert len(nums) >= 3\n        best = nums[0]');
    const r = await shrinkInput(runner, { code: BUGGY, reference: picky, meta: META, unordered: false, constraints: CONS, input: '[-3,-7,-2,-9,-4,-8]' });
    expect(JSON.parse(r.best)).toHaveLength(3);
  }, 60_000);

  it('nothing to shrink when the input passes', async () => {
    const r = await shrinkInput(runner, { code: BUGGY, reference: REFERENCE, meta: META, unordered: false, constraints: CONS, input: '[1,2]' });
    expect(r.stopped).toBe('not_failing');
  });
});

describe('expectation markers (real trace)', () => {
  it('points at the line that set the wrong value', async () => {
    const t = await trace(BUGGY, 'maxSubArray', PARAMS, '[-3,-2]');
    const last = t.steps.length - 1; // return step
    const fid = t.steps[last]!.stack[0]!.frameId;
    const m: Marker = { id: 'a', step: last, frameId: fid, func: 'maxSubArray', name: 'best', expected: '-2' };
    const r = evaluateMarker(t.steps, m);
    expect(r.ok).toBe(false);
    expect(r.actual).toBe(0);
    expect(r.lastWrite?.line).toBe(3); // `best = 0`
    expect(lastWrite(t.steps, last, fid, 'cur')?.line).toBe(6); // cur last changed by `cur = max(...)`
  });

  it('firstMismatch returns the earliest failing marker; parse errors are reported', async () => {
    const t = await trace(BUGGY, 'maxSubArray', PARAMS, '[-3,-2]');
    const fid = t.steps[0]!.stack[0]!.frameId;
    const at = (line: number) => t.steps.findIndex((s) => s.line === line && s.event === 'line');
    const ok: Marker = { id: 'ok', step: at(5), frameId: fid, func: 'maxSubArray', name: 'cur', expected: '0' };
    const bad: Marker = { id: 'bad', step: t.steps.length - 1, frameId: fid, func: 'maxSubArray', name: 'best', expected: '-2' };
    expect(firstMismatch(t.steps, [bad, ok])?.marker.id).toBe('bad');
    expect(firstMismatch(t.steps, [ok])).toBeNull();
    const typo = evaluateMarker(t.steps, { ...ok, expected: '[1,' });
    expect(typo.parseError).toBeTruthy();
  });
});

describe('invariants (checker.py on recorded snapshots)', () => {
  it('finds the first step where an invariant is false', async () => {
    await trace(BUGGY, 'maxSubArray', PARAMS, '[-3,-2]');
    const { results } = await checkLast(['best >= cur', 'best <= 0', 'cur == ', 'missing_name > 0', 'nums[5] > 0']);
    const [a, b, c, d, e] = results;
    // After `cur = max(-3, 0 + -3)` cur is -3 and best is 0: holds; it's never false here.
    expect(a!.firstFalse).toBeNull();
    expect(a!.applicable).toBeGreaterThan(0);
    expect(b!.firstFalse).toBeNull();
    expect(c!.compileError).toContain('SyntaxError');
    expect(d!.applicable).toBe(0); // never defined: doesn't apply
    expect(e!.firstError?.msg).toContain('IndexError');
  });

  it('reports the step and line of the first violation, with aliasing kept', async () => {
    const code = py(
      'class Solution:',
      '    def f(self, nums: List[int]) -> int:',
      '        a = nums',
      '        nums.append(9)',
      '        i = 0',
      '        while i <= len(nums):',
      '            i += 1',
      '        return i',
    );
    await trace(code, 'f', PARAMS, '[1,2]');
    const { results } = await checkLast(['a is nums', 'i < len(nums)', 'len(a) == 2']);
    expect(results[0]!.firstFalse).toBeNull(); // rebuilt with identity preserved
    expect(results[1]!.firstFalse?.line).toBe(6); // i == 3 == len(nums) at the loop check
    expect(results[2]!.firstFalse?.line).toBe(5); // after the append
  });

  it('skips steps where a value was truncated', async () => {
    const code = py('class Solution:', '    def f(self, nums: List[int]) -> int:', '        n = len(nums)', '        return n');
    await trace(code, 'f', PARAMS, `[${Array.from({ length: 250 }, (_, i) => i).join(',')}]`);
    const { results } = await checkLast(['len(nums) == n', 'n > 0']);
    expect(results[0]!.unknown).toBeGreaterThan(0);
    expect(results[0]!.applicable).toBe(0);
    expect(results[1]!.applicable).toBe(1);
  });
});
