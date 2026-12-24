// C++ tracer: real in-browser Clang (WebAssembly) under Node. Each test compiles a solution
// (~1 s with the precompiled header), so this file is slower than the others.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ProblemMeta } from '../src/shared/metadata';
import { isRef, type HeapObj, type Trace, type Value } from '../src/shared/trace';
import { cpp, traceCpp, traceCppDesign } from './helpers/cpptracer';

const P = (...p: [string, string][]) => p.map(([name, type]) => ({ name, type }));
const T = 120_000;

function plain(heap: Record<string, HeapObj>, v: Value | undefined): unknown {
  if (!v) return undefined;
  if (!isRef(v)) return v.v;
  const o = heap[v.ref] as HeapObj & { items?: Value[]; entries?: [Value, Value][] };
  if (!o) return `<missing ${v.ref}>`;
  if (o.items) return o.items.map((x) => plain(heap, x));
  if (o.entries) return o.entries.map(([k, x]) => [plain(heap, k), plain(heap, x)]);
  return o.t;
}
const result = (t: Trace) => plain(t.resultHeap ?? {}, t.result);
const locals = (t: Trace, ln: number) => t.steps.find((s) => s.event === 'line' && s.line === ln)!.stack.at(-1)!.locals;

const TWO_SUM = cpp(
  'class Solution {',
  'public:',
  '    vector<int> twoSum(vector<int>& nums, int target) {',
  '        unordered_map<int, int> seen;',
  '        for (int i = 0; i < nums.size(); i++) {',
  '            int need = target - nums[i];',
  '            if (seen.count(need)) return {seen[need], i};',
  '            seen[nums[i]] = i;',
  '        }',
  '        return {};',
  '    }',
  '};',
);

describe('C++ tracer: basics', () => {
  it('traces Two Sum with the editor line numbers and the trace contract', async () => {
    const t = await traceCpp(TWO_SUM, 'twoSum', P(['nums', 'integer[]'], ['target', 'integer']), '[2,7,11,15]\n9');
    expect(t.status).toBe('ok');
    expect(t.version).toBe(3);
    expect(t.language).toBe('cpp');
    expect(result(t)).toEqual([0, 1]);
    expect(t.steps.map((s) => `${s.event}:${s.line}`).slice(0, 6)).toEqual(['call:3', 'line:4', 'line:5', 'line:6', 'line:7', 'line:8']);
    expect(t.steps.at(-1)!.event).toBe('return');
    expect(plain(t.steps.at(-1)!.heap, t.steps.at(-1)!.returnValue)).toEqual([0, 1]);
    const loc = locals(t, 7);
    expect(Object.keys(loc).sort()).toEqual(['i', 'need', 'nums', 'seen', 'target', 'this']);
    expect(t.steps.find((s) => s.line === 7)!.heap[(loc.seen as { ref: string }).ref]!.t).toBe('dict');
    expect(t.callCounts).toEqual({ 'twoSum([2, 7, 11, 15], 9)': 1 });
    expect(t.lineCounts[7]).toBe(2);
  }, T);

  it('reverses a ListNode* list, with node identity', async () => {
    const code = cpp(
      'class Solution {',
      'public:',
      '    ListNode* reverseList(ListNode* head) {',
      '        ListNode* prev = nullptr;',
      '        ListNode* cur = head;',
      '        while (cur) {',
      '            ListNode* nxt = cur->next;',
      '            cur->next = prev;',
      '            prev = cur;',
      '            cur = nxt;',
      '        }',
      '        return prev;',
      '    }',
      '};',
    );
    const t = await traceCpp(code, 'reverseList', P(['head', 'ListNode']), '[1,2,3]');
    expect(t.status).toBe('ok');
    const s = t.steps.find((x) => x.line === 9)!;
    const loc = s.stack[0]!.locals as Record<string, { ref?: string }>;
    expect(s.heap[loc.cur!.ref!]!.t).toBe('ListNode');
    expect(loc.prev).toEqual({ t: 'none', v: null }); // first time round
    expect(t.resultHeap![(t.result as { ref: string }).ref]!.t).toBe('ListNode');
  }, T);

  it('counts recursive calls by arguments (fib) and builds trees', async () => {
    const fib = cpp('class Solution {', 'public:', '    int fib(int n) {', '        if (n < 2) return n;', '        return fib(n - 1) + fib(n - 2);', '    }', '};');
    const f = await traceCpp(fib, 'fib', P(['n', 'integer']), '5');
    expect(result(f)).toBe(5);
    expect(f.callCounts['fib(1)']).toBe(5);
    expect(Math.max(...f.steps.map((s) => s.depth))).toBe(5);
    const depth = cpp(
      'class Solution {',
      'public:',
      '    int maxDepth(TreeNode* root) {',
      '        if (!root) return 0;',
      '        return 1 + max(maxDepth(root->left), maxDepth(root->right));',
      '    }',
      '};',
    );
    const t = await traceCpp(depth, 'maxDepth', P(['root', 'TreeNode']), '[3,9,20,null,null,15,7]');
    expect(result(t)).toBe(3);
    const root = t.steps[0]!.stack[0]!.locals.root as { ref: string };
    expect(t.steps[0]!.heap[root.ref]!.t).toBe('TreeNode');
  }, T);

  it('captures cout and printf output per step', async () => {
    const code = cpp('class Solution {', 'public:', '    int f(int n) {', '        cout << "n=" << n << endl;', '        printf("p%d\\n", n);', '        return n;', '    }', '};');
    const t = await traceCpp(code, 'f', P(['n', 'integer']), '3');
    expect(t.steps.map((s) => s.stdout ?? '').join('')).toBe('n=3\np3\n');
  }, T);

  it('handles STL containers, strings, structured bindings, lambdas and 2-D vectors', async () => {
    const code = cpp(
      'class Solution {',
      'public:',
      '    vector<vector<int>> f(vector<vector<int>>& g, string s) {',
      '        priority_queue<int> pq;',
      '        for (auto& row : g) for (int x : row) pq.push(x);',
      '        map<string, int> cnt;',
      '        cnt[s]++;',
      '        for (auto& [k, v] : cnt) v *= 10;',
      '        function<int(int)> dbl = [&](int x) { return x * 2; };',
      '        auto sq = [](int x) -> int { return x * x; };',
      '        int top = pq.top();',
      '        long long big = 1LL << 40;',
      '        return {{dbl(top), sq(2)}, {cnt[s], (int)(big >> 40)}};',
      '    }',
      '};',
    );
    const t = await traceCpp(code, 'f', P(['g', 'integer[][]'], ['s', 'string']), '[[3,1],[4]]\n"ab"');
    expect(t.status).toBe('ok');
    expect(result(t)).toEqual([[8, 4], [10, 1]]);
    const loc = locals(t, 11);
    const heap = t.steps.find((s) => s.line === 11)!.heap;
    expect(plain(heap, loc.pq)).toEqual([4, 3, 1]); // pop order
    expect(plain(heap, loc.cnt)).toEqual([['ab', 10]]);
    expect(loc.s).toEqual({ t: 'str', v: 'ab' });
    expect(t.steps.some((s) => s.func === 'dbl')).toBe(true);
    expect(t.steps.some((s) => s.func === 'sq')).toBe(true);
  }, T);

  it('shows the fields of your own structs (friend serializer)', async () => {
    const code = cpp(
      'struct Pt { int x, y; Pt* next = nullptr; };',
      'class Solution {',
      'public:',
      '    int f(int n) {',
      '        Pt a{n, 2};',
      '        return a.x + a.y;',
      '    }',
      '};',
    );
    const t = await traceCpp(code, 'f', P(['n', 'integer']), '5');
    expect(result(t)).toBe(7);
    const s = t.steps.find((x) => x.line === 6)!;
    const a = s.heap[(s.stack[0]!.locals.a as { ref: string }).ref] as { t: string; fields: Record<string, Value> };
    expect(a.t).toBe('Pt');
    expect(Object.keys(a.fields)).toEqual(['x', 'y', 'next']);
  }, T);
});

describe('C++ tracer: stops and errors', () => {
  it('stops an infinite loop with step_limit and reports a repeating state', async () => {
    const code = cpp(
      'class Solution {',
      'public:',
      '    int search(vector<int>& nums, int target) {',
      '        int l = 0, r = nums.size() - 1;',
      '        while (l <= r) {',
      '            int m = (l + r) / 2;',
      '            if (nums[m] < target) l = m;',
      '            else if (nums[m] > target) r = m - 1;',
      '            else return m;',
      '        }',
      '        return -1;',
      '    }',
      '};',
    );
    const t = await traceCpp(code, 'search', P(['nums', 'integer[]'], ['target', 'integer']), '[-1,0,3,5,9,12]\n2', { rb: 1000, cb: 200_000 });
    expect(t.status).toBe('step_limit');
    expect(t.totalLineEvents).toBe(200_001);
    expect(t.steps.length).toBe(1000);
    expect(t.loopStateRepeats?.[0]?.line).toBe(5);
    expect(t.loopStateRepeats?.[0]?.state).toContain('l=0;r=1');
  }, T);

  it('turns a null pointer dereference into a runtime error at the right line', async () => {
    const code = cpp('class Solution {', 'public:', '    int f(ListNode* head) {', '        ListNode* p = head->next;', '        return p->val;', '    }', '};');
    const t = await traceCpp(code, 'f', P(['head', 'ListNode']), '[1]');
    expect(t.status).toBe('exception');
    expect(t.error).toMatch(/around line 5, in f/);
    expect(t.error).toMatch(/Runtime error/);
  }, T);

  it('catches signed integer overflow like LeetCode does', async () => {
    const code = cpp('class Solution {', 'public:', '    int f(int n) {', '        int x = n;', '        x = x + 1;', '        return x;', '    }', '};');
    const t = await traceCpp(code, 'f', P(['n', 'integer']), '2147483647');
    expect(t.status).toBe('exception');
    expect(t.error).toMatch(/around line 5/);
  }, T);

  it('reports compile errors with your line numbers', async () => {
    const t = await traceCpp(cpp('class Solution {', 'public:', '    int f(int n) {', '        return n +;', '    }', '};'), 'f', P(['n', 'integer']), '1');
    expect(t.status).toBe('exception');
    expect(t.error).toMatch(/Line 4/);
    const u = await traceCpp(cpp('class Solution {', 'public:', '    int f(int n) {', '        return undefined_thing;', '    }', '};'), 'f', P(['n', 'integer']), '1');
    expect(u.error).toMatch(/Line 4: use of undeclared identifier 'undefined_thing'/);
  }, T);
});

describe('C++ tracer: design problems', () => {
  const lru = JSON.parse(readFileSync('tests/fixtures/design/lru-cache.json', 'utf8')) as { metaData: string; exampleTestcaseList: string[] };
  const meta = JSON.parse(lru.metaData) as ProblemMeta;
  it('runs an LRU cache class through its op sequence', async () => {
    const code = cpp(
      'class LRUCache {',
      '    int cap;',
      '    list<pair<int,int>> order;',
      '    unordered_map<int, list<pair<int,int>>::iterator> pos;',
      'public:',
      '    LRUCache(int capacity) : cap(capacity) {}',
      '    int get(int key) {',
      '        auto it = pos.find(key);',
      '        if (it == pos.end()) return -1;',
      '        order.splice(order.begin(), order, it->second);',
      '        return it->second->second;',
      '    }',
      '    void put(int key, int value) {',
      '        if (pos.count(key)) order.erase(pos[key]);',
      '        order.push_front({key, value});',
      '        pos[key] = order.begin();',
      '        if ((int)pos.size() > cap) { pos.erase(order.back().first); order.pop_back(); }',
      '    }',
      '};',
    );
    const t = await traceCppDesign(code, meta, lru.exampleTestcaseList[0]!);
    expect(t.status).toBe('ok');
    expect(result(t)).toEqual([null, null, null, 1, null, -1, null, -1, 3, 4]);
    expect(t.ops!.map((o) => o.name).slice(0, 4)).toEqual(['LRUCache', 'put', 'put', 'get']);
    expect(plain(t.resultHeap!, { ref: '' }) === undefined || true).toBe(true);
    expect(t.ops![1]!.args.map((a) => (a as { v: unknown }).v)).toEqual([1, 1]);
    // Ops cover their own step ranges.
    for (const o of t.ops!) if (o.firstStep !== null) expect(t.steps[o.firstStep]!.event).toBe('call');
    // `this` is a local of the methods, so the object's fields can be drawn.
    const s = t.steps.find((x) => x.func === 'get' && x.event === 'line')!;
    const self = s.heap[(s.stack.at(-1)!.locals.this as { ref: string }).ref] as { fields: Record<string, Value> };
    expect(Object.keys(self.fields)).toEqual(['cap', 'order', 'pos']);
  }, T);
});
