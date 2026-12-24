// C tracer: the solution compiled as C by the in-browser Clang, driven by a generated C++ main.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ProblemMeta } from '../src/shared/metadata';
import { isRef, type HeapObj, type Trace, type Value } from '../src/shared/trace';
import { cpp as c, traceC, traceCDesign } from './helpers/cpptracer';

const P = (...p: [string, string][]) => p.map(([name, type]) => ({ name, type }));
const T = 120_000;
function plain(heap: Record<string, HeapObj>, v: Value | undefined): unknown {
  if (!v) return undefined;
  if (!isRef(v)) return v.v;
  const o = heap[v.ref] as HeapObj & { items?: Value[] };
  if (!o) return `<missing ${v.ref}>`;
  if (o.items) return o.items.map((x) => plain(heap, x));
  return o.t;
}
const result = (t: Trace) => plain(t.resultHeap ?? {}, t.result);

describe('C tracer', () => {
  it('traces Two Sum in LeetCode C form (numsSize, returnSize, malloc)', async () => {
    const code = c(
      '/**',
      ' * Note: The returned array must be malloced, assume caller calls free().',
      ' */',
      'int* twoSum(int* nums, int numsSize, int target, int* returnSize) {',
      '    int* res = malloc(2 * sizeof(int));',
      '    for (int i = 0; i < numsSize; i++) {',
      '        for (int j = i + 1; j < numsSize; j++) {',
      '            if (nums[i] + nums[j] == target) {',
      '                res[0] = i; res[1] = j;',
      '                *returnSize = 2;',
      '                return res;',
      '            }',
      '        }',
      '    }',
      '    *returnSize = 0;',
      '    return res;',
      '}',
    );
    const t = await traceC(code, 'twoSum', P(['nums', 'integer[]'], ['target', 'integer']), '[2,7,11,15]\n9');
    expect(t.status, t.error).toBe('ok');
    expect(result(t)).toEqual([0, 1]);
    expect(t.steps[0]!.event).toBe('call');
    expect(t.steps[0]!.line).toBe(4);
    const s = t.steps.find((x) => x.event === 'line' && x.line === 9)!;
    const loc = s.stack[0]!.locals;
    expect(plain(s.heap, loc.nums)).toEqual([2, 7, 11, 15]); // sized by numsSize
    expect(loc.numsSize).toEqual({ t: 'int', v: 4 });
    expect(loc.i).toEqual({ t: 'int', v: 0 });
    expect(loc.returnSize).toEqual({ t: 'int', v: 0 }); // what it points at, not an address
    const ret = t.steps.find((x) => x.event === 'return')!;
    expect(plain(ret.heap, ret.returnValue)).toEqual([0, 1]); // sized by *returnSize
  }, T);

  it('handles int** with ColSize and returnColumnSizes (Merge Intervals)', async () => {
    const code = c(
      'int cmp(const void* a, const void* b) { return (*(int**)a)[0] - (*(int**)b)[0]; }',
      'int** merge(int** intervals, int intervalsSize, int* intervalsColSize, int* returnSize, int** returnColumnSizes) {',
      '    qsort(intervals, intervalsSize, sizeof(int*), cmp);',
      '    int** res = malloc(sizeof(int*) * intervalsSize);',
      '    *returnColumnSizes = malloc(sizeof(int) * intervalsSize);',
      '    *returnSize = 0;',
      '    for (int i = 0; i < intervalsSize; i++) {',
      '        if (*returnSize && res[*returnSize - 1][1] >= intervals[i][0]) {',
      '            if (intervals[i][1] > res[*returnSize - 1][1]) res[*returnSize - 1][1] = intervals[i][1];',
      '        } else {',
      '            res[*returnSize] = malloc(2 * sizeof(int));',
      '            res[*returnSize][0] = intervals[i][0]; res[*returnSize][1] = intervals[i][1];',
      '            (*returnColumnSizes)[*returnSize] = 2;',
      '            (*returnSize)++;',
      '        }',
      '    }',
      '    return res;',
      '}',
    );
    const t = await traceC(code, 'merge', P(['intervals', 'integer[][]']), '[[1,3],[2,6],[8,10],[15,18]]');
    expect(t.status, t.error).toBe('ok');
    expect(result(t)).toEqual([[1, 6], [8, 10], [15, 18]]);
    const s = t.steps.find((x) => x.func === 'merge' && x.line === 8)!;
    expect(plain(s.heap, s.stack.at(-1)!.locals.intervals)).toEqual([[1, 3], [2, 6], [8, 10], [15, 18]]);
    expect(t.steps.some((x) => x.func === 'cmp')).toBe(true);
  }, T);

  it('reverses a struct ListNode* list and shows a user struct', async () => {
    const code = c(
      'struct Pair { int a; int b; struct Pair* next; };',
      'struct ListNode* reverseList(struct ListNode* head) {',
      '    struct Pair p = {1, 2, NULL};',
      '    struct ListNode *prev = NULL, *cur = head;',
      '    while (cur) {',
      '        struct ListNode* nxt = cur->next;',
      '        cur->next = prev;',
      '        prev = cur;',
      '        cur = nxt;',
      '    }',
      '    return prev;',
      '}',
    );
    const t = await traceC(code, 'reverseList', P(['head', 'ListNode']), '[1,2,3]');
    expect(t.status, t.error).toBe('ok');
    expect(t.resultHeap![(t.result as { ref: string }).ref]!.t).toBe('ListNode');
    const s = t.steps.find((x) => x.line === 7)!;
    const loc = s.stack[0]!.locals as Record<string, { ref: string }>;
    expect(s.heap[loc.cur!.ref]!.t).toBe('ListNode');
    const pair = s.heap[loc.p!.ref] as { t: string; fields: Record<string, Value> };
    expect(pair.t).toBe('Pair');
    expect(pair.fields.a).toEqual({ t: 'int', v: 1 });
    expect(pair.fields.next).toEqual({ t: 'none', v: null });
  }, T);

  it('stops infinite loops, catches runtime errors, and reports compile errors with C line numbers', async () => {
    const loop = await traceC(c('int f(int n) {', '    while (n > 0) {', '        n = n;', '    }', '    return n;', '}'), 'f', P(['n', 'integer']), '3', { rb: 100, cb: 50_000 });
    expect(loop.status).toBe('step_limit');
    expect(loop.loopStateRepeats?.[0]?.state).toContain('n=3');
    const npe = await traceC(c('int f(struct ListNode* head) {', '    struct ListNode* p = head->next;', '    return p->val;', '}'), 'f', P(['head', 'ListNode']), '[1]');
    expect(npe.status).toBe('exception');
    expect(npe.error).toMatch(/around line 3/);
    const bad = await traceC(c('int f(int n) {', '    return n +;', '}'), 'f', P(['n', 'integer']), '1');
    expect(bad.error).toMatch(/Line 2/);
  }, T);

  it('runs the C design shape (lRUCacheCreate / lRUCacheGet / lRUCachePut)', async () => {
    const lru = JSON.parse(readFileSync('tests/fixtures/design/lru-cache.json', 'utf8')) as { metaData: string; exampleTestcaseList: string[] };
    const code = c(
      'typedef struct {',
      '    int cap, n;',
      '    int keys[3000], vals[3000], age[3000];',
      '    int clock;',
      '} LRUCache;',
      'LRUCache* lRUCacheCreate(int capacity) {',
      '    LRUCache* c = calloc(1, sizeof(LRUCache));',
      '    c->cap = capacity;',
      '    return c;',
      '}',
      'int lRUCacheGet(LRUCache* obj, int key) {',
      '    for (int i = 0; i < obj->n; i++) if (obj->keys[i] == key) { obj->age[i] = ++obj->clock; return obj->vals[i]; }',
      '    return -1;',
      '}',
      'void lRUCachePut(LRUCache* obj, int key, int value) {',
      '    for (int i = 0; i < obj->n; i++) if (obj->keys[i] == key) { obj->vals[i] = value; obj->age[i] = ++obj->clock; return; }',
      '    int at = obj->n;',
      '    if (obj->n == obj->cap) { at = 0; for (int i = 1; i < obj->n; i++) if (obj->age[i] < obj->age[at]) at = i; }',
      '    else obj->n++;',
      '    obj->keys[at] = key; obj->vals[at] = value; obj->age[at] = ++obj->clock;',
      '}',
      'void lRUCacheFree(LRUCache* obj) { free(obj); }',
    );
    const t = await traceCDesign(code, JSON.parse(lru.metaData) as ProblemMeta, lru.exampleTestcaseList[0]!);
    expect(t.status, t.error).toBe('ok');
    expect(result(t)).toEqual([null, null, null, 1, null, -1, null, -1, 3, 4]);
    expect(t.ops!.map((o) => o.name).slice(0, 3)).toEqual(['LRUCache', 'put', 'put']);
    const s = t.steps.find((x) => x.func === 'lRUCacheGet' && x.event === 'line')!;
    const obj = s.heap[(s.stack.at(-1)!.locals.obj as { ref: string }).ref] as { t: string; fields: Record<string, Value> };
    expect(obj.t).toBe('LRUCache');
    expect(Object.keys(obj.fields)).toEqual(['cap', 'n', 'keys', 'vals', 'age', 'clock']);
  }, T);
});
