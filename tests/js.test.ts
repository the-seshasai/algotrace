import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { instrument } from '../src/tracer/js/instrument';
import { isRef, type HeapObj, type Trace, type Value } from '../src/shared/trace';
import type { ProblemMeta } from '../src/shared/metadata';
import { js, traceJs, traceJsDesign } from './helpers/jstracer';

const P = (...p: [string, string][]) => p.map(([name, type]) => ({ name, type }));

/** Plain value of a Value in a heap (lists, dict entries, node fields by name). */
function plain(heap: Record<string, HeapObj>, v: Value | undefined): unknown {
  if (!v) return undefined;
  if (!isRef(v)) return v.v;
  const o = heap[v.ref] as HeapObj & { items?: Value[]; fields?: Record<string, Value> };
  if (o.items) return o.items.map((x) => plain(heap, x));
  return o.t;
}
const result = (t: Trace) => plain(t.resultHeap ?? {}, t.result);

const TWO_SUM = js(
  '/**',
  ' * @param {number[]} nums',
  ' */',
  'var twoSum = function(nums, target) {',
  '    const seen = new Map();',
  '    for (let i = 0; i < nums.length; i++) {',
  '        const need = target - nums[i];',
  '        if (seen.has(need)) return [seen.get(need), i];',
  '        seen.set(nums[i], i);',
  '    }',
  '    return [];',
  '};',
);

describe('JavaScript tracer: basics', () => {
  it('traces Two Sum with the same contract as Python', async () => {
    const t = await traceJs(TWO_SUM, 'twoSum', P(['nums', 'integer[]'], ['target', 'integer']), '[2,7,11,15]\n9');
    expect(t.status).toBe('ok');
    expect(t.version).toBe(3);
    expect(t.language).toBe('javascript');
    expect(result(t)).toEqual([0, 1]);
    expect(t.steps[0]!.event).toBe('call');
    expect(t.steps[0]!.line).toBe(4);
    expect(t.steps.at(-1)!.event).toBe('return');
    // Lines are the editor's lines.
    const lines = t.steps.filter((s) => s.event === 'line').map((s) => s.line);
    expect(lines.slice(0, 4)).toEqual([5, 6, 7, 8]);
    // `seen` is a Map shown as a dict; `i` and `need` appear once declared.
    const s = t.steps.find((x) => x.event === 'line' && x.line === 8)!;
    const loc = s.stack[0]!.locals;
    expect(Object.keys(loc).sort()).toEqual(['i', 'need', 'nums', 'seen', 'target']);
    expect(s.heap[(loc.seen as { ref: string }).ref]!.t).toBe('dict');
    expect(t.lineCounts[6]).toBe(2);
  });

  it('keeps object identity across steps (aliasing)', async () => {
    const code = js('var f = function(nums) {', '    const a = nums;', '    a.push(1);', '    return nums.length;', '};');
    const t = await traceJs(code, 'f', P(['nums', 'integer[]']), '[5]');
    const s = t.steps.find((x) => x.line === 4)!;
    const loc = s.stack[0]!.locals as Record<string, { ref: string }>;
    expect(loc.a!.ref).toBe(loc.nums!.ref);
  });

  it('builds ListNode inputs and returns them; shows recursion counts', async () => {
    const rev = js(
      'var reverseList = function(head) {',
      '    let prev = null, cur = head;',
      '    while (cur) {',
      '        const nxt = cur.next;',
      '        cur.next = prev;',
      '        prev = cur;',
      '        cur = nxt;',
      '    }',
      '    return prev;',
      '};',
    );
    const t = await traceJs(rev, 'reverseList', P(['head', 'ListNode']), '[1,2,3]');
    expect(t.status).toBe('ok');
    const head = t.resultHeap![(t.result as { ref: string }).ref]!;
    expect(head.t).toBe('ListNode');
    const fib = js('var fib = function(n) {', '    if (n < 2) return n;', '    return fib(n - 1) + fib(n - 2);', '};');
    const f = await traceJs(fib, 'fib', P(['n', 'integer']), '5');
    expect(result(f)).toBe(5);
    expect(f.callCounts['fib(1)']).toBe(5);
    expect(f.callCounts['fib(3)']).toBe(2);
    expect(Math.max(...f.steps.map((s) => s.depth))).toBe(5);
  });

  it('builds TreeNode inputs', async () => {
    const code = js('var maxDepth = function(root) {', '    if (!root) return 0;', '    return 1 + Math.max(maxDepth(root.left), maxDepth(root.right));', '};');
    const t = await traceJs(code, 'maxDepth', P(['root', 'TreeNode']), '[3,9,20,null,null,15,7]');
    expect(result(t)).toBe(3);
    const s = t.steps[0]!;
    expect(s.heap[(s.stack[0]!.locals.root as { ref: string }).ref]!.t).toBe('TreeNode');
  });

  it('captures console.log as printed output', async () => {
    const code = js('var f = function(n) {', '    console.log("n is", n, [1, 2]);', '    return n;', '};');
    const t = await traceJs(code, 'f', P(['n', 'integer']), '3');
    expect(t.steps.map((s) => s.stdout).filter(Boolean).join('')).toBe('n is 3 [ 1, 2 ]\n');
  });

  it('shows null and undefined apart', async () => {
    const code = js('var f = function(n) {', '    let a = null, b;', '    return a;', '};');
    const t = await traceJs(code, 'f', P(['n', 'integer']), '1');
    const loc = t.steps.find((s) => s.line === 3)!.stack[0]!.locals;
    expect(loc.a).toEqual({ t: 'none', v: null });
    expect(loc.b).toEqual({ t: 'none', v: 'undefined' });
  });
});

describe('JavaScript tracer: stops and errors', () => {
  it('stops an infinite loop with step_limit and reports a repeating loop state', async () => {
    const code = js(
      'var search = function(nums, target) {',
      '    let l = 0, r = nums.length - 1;',
      '    while (l <= r) {',
      '        const m = (l + r) >> 1;',
      '        if (nums[m] < target) l = m;',
      '        else if (nums[m] > target) r = m - 1;',
      '        else return m;',
      '    }',
      '    return -1;',
      '};',
    );
    const t = await traceJs(code, 'search', P(['nums', 'integer[]'], ['target', 'integer']), '[-1,0,3,5,9,12]\n2', { rb: 1000, cb: 200_000 });
    expect(t.status).toBe('step_limit');
    expect(t.totalLineEvents).toBe(200_001);
    expect(t.steps.length).toBe(1000);
    expect(t.loopStateRepeats?.[0]?.line).toBe(3);
    expect(t.loopStateRepeats?.[0]?.state).toContain('l=0');
  });

  it("doesn't let the user's try/catch swallow the stop", async () => {
    const code = js('var f = function(n) {', '    try {', '        while (true) n++;', '    } catch (e) {', '        return -1;', '    }', '};', 'var g = function(n) {', '    try { for (;;) {} } catch { return -2; }', '};');
    expect((await traceJs(code, 'f', P(['n', 'integer']), '0', { rb: 10, cb: 5000 })).status).toBe('step_limit');
    expect((await traceJs(code, 'g', P(['n', 'integer']), '0', { rb: 10, cb: 5000 })).status).toBe('step_limit');
  });

  it('reports an exception with the line in your code', async () => {
    const code = js('var f = function(a) {', '    const x = null;', '    return x.length;', '};');
    const t = await traceJs(code, 'f', P(['a', 'integer']), '1');
    expect(t.status).toBe('exception');
    expect(t.error).toMatch(/line 3, in f/);
    expect(t.error).toMatch(/TypeError/);
    expect(t.steps.some((s) => s.event === 'exception' && s.line === 3)).toBe(true);
  });

  it('reports syntax errors and missing functions clearly', async () => {
    expect((await traceJs('var f = function( {', 'f', P(['a', 'integer']), '1')).error).toMatch(/SyntaxError on line 1/);
    expect((await traceJs('var g = () => 1;', 'f', P(['a', 'integer']), '1')).error).toMatch(/No function `f`/);
  });

  it('hints when a LeetCode-preloaded library is used', async () => {
    const t = await traceJs(js('var f = function(a) {', '    const pq = new MinPriorityQueue();', '};'), 'f', P(['a', 'integer']), '1');
    expect(t.error).toMatch(/MinPriorityQueue'? is not defined.*preloads/);
  });
});

describe('JavaScript tracer: scopes and syntax', () => {
  it('shows closure variables and never reads let/const before they are declared', async () => {
    const code = js(
      'var climb = function(n) {',
      '    const memo = new Map();',
      '    const dfs = (k) => {',
      '        if (k <= 1) return 1;',
      '        if (memo.has(k)) return memo.get(k);',
      '        const v = dfs(k - 1) + dfs(k - 2);',
      '        memo.set(k, v);',
      '        return v;',
      '    };',
      '    const ans = dfs(n);',
      '    return ans;',
      '};',
    );
    const t = await traceJs(code, 'climb', P(['n', 'integer']), '5');
    expect(result(t)).toBe(8);
    const inner = t.steps.find((s) => s.func === 'dfs' && s.line === 5)!;
    expect(Object.keys(inner.stack.at(-1)!.locals).sort()).toEqual(['k', 'memo']);
    // On line 10 (before `ans` is assigned), `ans` isn't shown.
    const outer = t.steps.find((s) => s.func === 'climb' && s.line === 10)!;
    expect(Object.keys(outer.stack[0]!.locals)).not.toContain('ans');
  });

  it('handles braceless bodies, labels, switch, expression arrows and object-literal arrows', async () => {
    const code = js(
      'var f = function(nums) {',
      '    let s = 0;',
      '    outer: for (let i = 0; i < nums.length; i++)',
      '        for (let j = 0; j < 3; j++) { if (j === 1) continue outer; s += nums[i]; }',
      '    switch (s) { case 6: s = 60; break; default: s = -1; }',
      '    const dbl = x => x * 2;',
      '    const box = () => ({ v: dbl(s) });',
      '    if (s > 0) return box().v;',
      '    else return 0;',
      '};',
    );
    const t = await traceJs(code, 'f', P(['nums', 'integer[]']), '[1,2,3]');
    expect(t.status).toBe('ok');
    expect(result(t)).toBe(120);
    expect(t.steps.some((s) => s.func === 'dbl')).toBe(true);
  });

  it('never changes which line code is on', () => {
    const src = readFileSync('tests/fixtures/two_sum.py', 'utf8').replace(/./g, ' '); // any text with the same line layout
    void src;
    const code = TWO_SUM;
    const out = instrument(code).code;
    expect(out.split('\n').length).toBe(code.split('\n').length);
  });
});

describe('JavaScript tracer: design problems and TypeScript', () => {
  const lru = JSON.parse(readFileSync('tests/fixtures/design/lru-cache.json', 'utf8')) as { metaData: string; exampleTestcaseList: string[] };
  const meta = JSON.parse(lru.metaData) as ProblemMeta;

  it('runs the prototype-style JavaScript starter shape', async () => {
    const code = js(
      'var LRUCache = function(capacity) {',
      '    this.cap = capacity;',
      '    this.m = new Map();',
      '};',
      'LRUCache.prototype.get = function(key) {',
      '    if (!this.m.has(key)) return -1;',
      '    const v = this.m.get(key);',
      '    this.m.delete(key); this.m.set(key, v);',
      '    return v;',
      '};',
      'LRUCache.prototype.put = function(key, value) {',
      '    this.m.delete(key);',
      '    this.m.set(key, value);',
      '    if (this.m.size > this.cap) this.m.delete(this.m.keys().next().value);',
      '};',
    );
    const t = await traceJsDesign(code, meta, lru.exampleTestcaseList[0]!);
    expect(t.status).toBe('ok');
    expect(result(t)).toEqual([null, null, null, 1, null, -1, null, -1, 3, 4]);
    expect(t.ops!.map((o) => o.name).slice(0, 3)).toEqual(['LRUCache', 'put', 'put']);
    // `this` is a local, so its fields can be drawn.
    const s = t.steps.find((x) => x.func === 'get' && x.event === 'line')!;
    expect(Object.keys(s.stack.at(-1)!.locals)).toContain('this');
  });

  it('runs the TypeScript class starter shape with types stripped and lines kept', async () => {
    const ts = js(
      'class LRUCache {',
      '    private cap: number;',
      '    private m: Map<number, number> = new Map();',
      '    constructor(capacity: number) {',
      '        this.cap = capacity;',
      '    }',
      '    get(key: number): number {',
      '        if (!this.m.has(key)) return -1;',
      '        const v = this.m.get(key)!;',
      '        this.m.delete(key); this.m.set(key, v);',
      '        return v;',
      '    }',
      '    put(key: number, value: number): void {',
      '        this.m.delete(key);',
      '        this.m.set(key, value);',
      '        if (this.m.size > this.cap) this.m.delete(this.m.keys().next().value!);',
      '    }',
      '}',
    );
    const t = await traceJsDesign(ts, meta, lru.exampleTestcaseList[0]!, { typescript: true });
    expect(t.status).toBe('ok');
    expect(result(t)).toEqual([null, null, null, 1, null, -1, null, -1, 3, 4]);
    expect(t.steps.find((s) => s.func === 'get' && s.event === 'line')!.line).toBe(8);
  });

  it('traces a TypeScript function solution', async () => {
    const ts = js('function twoSum(nums: number[], target: number): number[] {', '    const seen: Record<number, number> = {};', '    for (let i = 0; i < nums.length; i++) {', '        if (target - nums[i] in seen) return [seen[target - nums[i]], i];', '        seen[nums[i]] = i;', '    }', '    return [];', '};');
    const t = await traceJs(ts, 'twoSum', P(['nums', 'integer[]'], ['target', 'integer']), '[3,2,4]\n6', { typescript: true });
    expect(result(t)).toEqual([1, 2]);
    expect(t.steps[0]!.line).toBe(1);
  });
});

describe('language routing and display', () => {
  it('maps editor ids and guesses pasted code', async () => {
    const { editorCodeLang, guessCodeLang } = await import('../src/leetcode/language');
    expect(editorCodeLang('python3')).toEqual({ language: 'python', typescript: false });
    expect(editorCodeLang('javascript')).toEqual({ language: 'javascript', typescript: false });
    expect(editorCodeLang('typescript')).toEqual({ language: 'javascript', typescript: true });
    expect(editorCodeLang('cpp')).toEqual({ language: 'cpp', typescript: false });
    expect(editorCodeLang('java')).toBeNull();
    expect(editorCodeLang('c')).toEqual({ language: 'cpp', typescript: false, c: true });
    expect(guessCodeLang('int* twoSum(int* nums, int numsSize, int target, int* returnSize) {\n    return 0;\n}').c).toBe(true);
    expect(guessCodeLang('class Solution {\npublic:\n    int f(vector<int>& a) { return a.size(); }\n};').language).toBe('cpp');
    expect(guessCodeLang('class Solution:\n    def f(self): pass').language).toBe('python');
    expect(guessCodeLang('var f = function(a) { return a; };')).toEqual({ language: 'javascript', typescript: false });
    expect(guessCodeLang('function f(a: number): number { return a; }')).toEqual({ language: 'javascript', typescript: true });
  });

  it('spells values per language', async () => {
    const { setDisplayLanguage } = await import('../src/shared/display');
    const { primText } = await import('../src/ui/format');
    const { showPlain } = await import('../src/analysis/values');
    setDisplayLanguage('javascript');
    expect([primText({ t: 'none', v: null }), primText({ t: 'none', v: 'undefined' }), primText({ t: 'bool', v: true })]).toEqual(['null', 'undefined', 'true']);
    expect(showPlain([null, true])).toBe('[null, true]');
    setDisplayLanguage('python');
    expect(showPlain([null, true])).toBe('[None, True]');
  });

  it('flattens `this` fields like `self`', async () => {
    const { frameLocals } = await import('../src/ui/locals');
    const heap = { o: { t: 'LRUCache', fields: { cap: { t: 'int' as const, v: 2 } } } };
    expect(frameLocals({ this: { ref: 'o' }, key: { t: 'int', v: 1 } }, heap)).toEqual({ 'this.cap': { t: 'int', v: 2 }, key: { t: 'int', v: 1 } });
  });

  it('uses higher speed limits for JavaScript', async () => {
    const { verdictFor } = await import('../src/analysis/complexity');
    expect(verdictFor(5e7, 'python')).toBe('risky');
    expect(verdictFor(5e7, 'javascript')).toBe('ok');
  });

  it('judges JavaScript code against a Python reference', async () => {
    const { judgeOnce } = await import('../src/tracer/shrinker');
    const { runSpecs } = await import('./helpers/tracer');
    const { runJob } = await import('../src/tracer/js/engine');
    const variant = (await import('@jitl/quickjs-wasmfile-release-sync')).default;
    const { newQuickJSWASMModuleFromVariant } = await import('quickjs-emscripten-core');
    const QJS = await newQuickJSWASMModuleFromVariant(variant);
    const runner = {
      async run(o: import('../src/tracer/client').RunOptions) {
        const rb = o.recordBudget ?? 0, cb = o.countBudget ?? 300_000;
        const trace = o.language === 'javascript'
          ? JSON.parse(runJob(QJS, { id: 1, code: o.code, methodName: o.methodName, args: o.args, recordBudget: rb, countBudget: cb, typescript: !!o.typescript }))
          : await runSpecs(o.code, o.methodName, JSON.stringify(o.args), rb, cb);
        return { ok: true as const, trace, ms: 0 };
      },
    };
    const buggy = js('var maxSubArray = function(nums) {', '    let best = 0, cur = 0;', '    for (const x of nums) { cur = Math.max(x, cur + x); best = Math.max(best, cur); }', '    return best;', '};');
    const ref = 'class Solution:\n    def maxSubArray(self, nums):\n        return max(sum(nums[i:j]) for i in range(len(nums)) for j in range(i + 1, len(nums) + 1))\n';
    const meta = { name: 'maxSubArray', params: [{ name: 'nums', type: 'integer[]' }] };
    const j = { code: buggy, reference: ref, meta, unordered: false, codeLang: { language: 'javascript' as const, typescript: false }, refLang: { language: 'python' as const, typescript: false } };
    expect(await judgeOnce(runner, j, '[-3,-1]')).toEqual({ kind: 'differs', user: 0, ref: -1 });
    expect(await judgeOnce(runner, j, '[1,-2,3]')).toEqual({ kind: 'same', user: 3 });
  });
});
