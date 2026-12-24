import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { designToTestcase, opLabel, parseDesign } from '../src/input/design';
import { expectedFor, extractExamples } from '../src/leetcode/examples';
import { designCtorParams, isDesign, type ProblemMeta } from '../src/shared/metadata';
import { isRef, type HeapObj, type Trace, type Value } from '../src/shared/trace';
import { py, traceDesign } from './helpers/tracer';

interface Fixture {
  metaData: string;
  exampleTestcaseList: string[];
  content: string;
}
const fx = (slug: string) => JSON.parse(readFileSync(`tests/fixtures/design/${slug}.json`, 'utf8')) as Fixture;
const twitter = fx('design-twitter');
const lru = fx('lru-cache');
const meta = (f: Fixture) => JSON.parse(f.metaData) as ProblemMeta;

describe('design metaData (real 355 / 146)', () => {
  it('is recognised as design, with constructor params read safely', () => {
    const t = meta(twitter);
    const l = meta(lru);
    expect(isDesign(t) && isDesign(l)).toBe(true);
    expect(designCtorParams(t)).toEqual([]);
    expect(designCtorParams(l)).toEqual([{ type: 'integer', name: 'capacity' }]);
    // A normal problem has no own `constructor` key: must not pick up Object.prototype's.
    expect(designCtorParams({ name: 'twoSum', params: [] })).toEqual([]);
    expect(isDesign({ name: 'twoSum', params: [] })).toBe(false);
  });
});

describe('parseDesign', () => {
  it('parses Design Twitter example 1', () => {
    const t = meta(twitter);
    if (!isDesign(t)) throw new Error('not design');
    const r = parseDesign(t, twitter.exampleTestcaseList[0]!);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.classname).toBe('Twitter');
    expect(r.value.ctor).toEqual([]);
    expect(r.value.ops.map((o) => opLabel(o.name, o.args))).toEqual([
      'postTweet(1, 5)', 'getNewsFeed(1)', 'follow(1, 2)', 'postTweet(2, 6)', 'getNewsFeed(1)', 'unfollow(1, 2)', 'getNewsFeed(1)',
    ]);
    // Round-trips to the same test case.
    expect(designToTestcase(r.value)).toBe(twitter.exampleTestcaseList[0]);
  });

  it('parses LRU Cache with its constructor argument', () => {
    const l = meta(lru);
    if (!isDesign(l)) throw new Error('not design');
    const r = parseDesign(l, lru.exampleTestcaseList[0]!);
    expect(r.ok && r.value.ctor.map((a) => a.raw)).toEqual(['2']);
    expect(r.ok && r.value.ops.length).toBe(9);
  });

  it.each([
    ['["Twitter","postTweet"]', /2 lines/],
    ['["Twitter","postTweet"]\n[[]]', /2 operations but 1 argument lists/],
    ['["Tweeter"]\n[[]]', /first operation must be "Twitter"/],
    ['["Twitter","tweet"]\n[[],[1]]', /#2 "tweet" is not a method/],
    ['["Twitter","postTweet"]\n[[],[1]]', /#2 postTweet takes 2 argument/],
    ['["Twitter","postTweet"]\n[[],[1,"x"]]', /#2 postTweet: tweetId/],
  ])('rejects %j', (tc, msg) => {
    const t = meta(twitter);
    if (!isDesign(t)) throw new Error('not design');
    const r = parseDesign(t, tc);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(msg);
  });
});

describe('design examples in the description (real HTML)', () => {
  it('reads the two-line input and its output', () => {
    expect(extractExamples(twitter.content)).toEqual([
      {
        input: '["Twitter", "postTweet", "getNewsFeed", "follow", "postTweet", "getNewsFeed", "unfollow", "getNewsFeed"]\n[[], [1, 5], [1], [1, 2], [2, 6], [1], [1, 2], [1]]',
        output: '[null, null, [5], null, null, [6, 5], null, [5]]',
      },
    ]);
  });

  it('matches the expected output to the example test case', () => {
    expect(expectedFor(extractExamples(lru.content), [], lru.exampleTestcaseList[0]!)).toBe('[null, null, null, 1, null, -1, null, -1, 3, 4]');
  });
});

// ---- harness.run_design (real Pyodide) ----

const TWITTER = py(
  'class Twitter:',
  '    def __init__(self):',
  '        self.t = 0',
  '        self.tweets = defaultdict(list)',
  '        self.follows = defaultdict(set)',
  '    def postTweet(self, userId: int, tweetId: int) -> None:',
  '        self.t += 1',
  '        self.tweets[userId].append((self.t, tweetId))',
  '    def getNewsFeed(self, userId: int) -> List[int]:',
  '        people = self.follows[userId] | {userId}',
  '        all_t = [x for p in people for x in self.tweets[p]]',
  '        return [tid for _, tid in heapq.nlargest(10, all_t)]',
  '    def follow(self, followerId: int, followeeId: int) -> None:',
  '        self.follows[followerId].add(followeeId)',
  '    def unfollow(self, followerId: int, followeeId: int) -> None:',
  '        self.follows[followerId].discard(followeeId)',
);

const LRU = (bug: boolean) =>
  py(
    'class LRUCache:',
    '    def __init__(self, capacity: int):',
    '        self.cap = capacity',
    '        self.d = OrderedDict()',
    '    def get(self, key: int) -> int:',
    '        if key not in self.d:',
    '            return -1',
    bug ? '        pass' : '        self.d.move_to_end(key)',
    '        return self.d[key]',
    '    def put(self, key: int, value: int) -> None:',
    '        self.d[key] = value',
    '        self.d.move_to_end(key)',
    '        if len(self.d) > self.cap:',
    '            self.d.popitem(last=False)',
  );

/** Plain JSON-ish result of an op, read from resultHeap. */
function plain(t: Trace, v: Value): unknown {
  if (!isRef(v)) return v.v;
  const o = t.resultHeap![v.ref] as HeapObj & { items?: Value[] };
  return o.items ? o.items.map((x) => plain(t, x)) : o.t;
}

describe('run_design', () => {
  it('runs Design Twitter example 1 and records every op', async () => {
    const t = await traceDesign(TWITTER, meta(twitter), twitter.exampleTestcaseList[0]!);
    expect(t.status).toBe('ok');
    expect(t.version).toBe(3);
    expect(t.ops!.map((o) => o.name)).toEqual(['Twitter', 'postTweet', 'getNewsFeed', 'follow', 'postTweet', 'getNewsFeed', 'unfollow', 'getNewsFeed']);
    expect(plain(t, t.result!)).toEqual([null, null, [5], null, null, [6, 5], null, [5]]);
    // Ops cover consecutive, non-overlapping step ranges, in order.
    let prev = -1;
    for (const o of t.ops!) {
      expect(o.firstStep).toBe(prev + 1);
      expect(o.lastStep!).toBeGreaterThanOrEqual(o.firstStep!);
      prev = o.lastStep!;
    }
    expect(prev).toBe(t.steps.length - 1);
    // A step inside op #6 (getNewsFeed) shows the object's fields through self.
    const s = t.steps[t.ops![5]!.firstStep! + 1]!;
    expect(s.func).toBe('getNewsFeed');
    expect(Object.keys(s.stack[0]!.locals)).toContain('self');
  });

  it('passes the constructor argument and shows the buggy op', async () => {
    const tc = lru.exampleTestcaseList[0]!;
    const good = await traceDesign(LRU(false), meta(lru), tc);
    expect(plain(good, good.result!)).toEqual([null, null, null, 1, null, -1, null, -1, 3, 4]);
    const bad = await traceDesign(LRU(true), meta(lru), tc);
    // get(1) no longer refreshes key 1, so put(3,3) evicts 1 instead of 2.
    expect(plain(bad, bad.result!)).toEqual([null, null, null, 1, null, 2, null, -1, 3, 4]);
  });

  it('keeps each result as it was when returned', async () => {
    const code = py(
      'class Box:',
      '    def __init__(self):',
      '        self.items = []',
      '    def add(self, x: int) -> List[int]:',
      '        self.items.append(x)',
      '        return self.items',
    );
    const m: ProblemMeta = { classname: 'Box', methods: [{ name: 'add', params: [{ name: 'x', type: 'integer' }], return: { type: 'integer[]' } }] };
    const t = await traceDesign(code, m, '["Box","add","add"]\n[[],[1],[2]]');
    expect(plain(t, t.result!)).toEqual([null, [1], [1, 2]]);
  });

  it('stops at an op that raises, naming it', async () => {
    const code = py(
      'class S:',
      '    def __init__(self):',
      '        self.a = []',
      '    def pop(self) -> int:',
      '        return self.a.pop()',
    );
    const m: ProblemMeta = { classname: 'S', methods: [{ name: 'pop', params: [], return: { type: 'integer' } }] };
    const t = await traceDesign(code, m, '["S","pop","pop"]\n[[],[],[]]');
    expect(t.status).toBe('exception');
    expect(t.ops!.length).toBe(2);
    expect(t.ops![1]!.error).toMatch(/IndexError/);
    expect(t.error).toMatch(/line 5/);
  });

  it('stops an infinite loop inside one op with step_limit', async () => {
    const code = py(
      'class L:',
      '    def __init__(self):',
      '        self.n = 0',
      '    def spin(self) -> None:',
      '        while True:',
      '            self.n += 0',
    );
    const m: ProblemMeta = { classname: 'L', methods: [{ name: 'spin', params: [], return: { type: 'void' } }] };
    const t = await traceDesign(code, m, '["L","spin","spin"]\n[[],[],[]]', 1000, 20_000);
    expect(t.status).toBe('step_limit');
    expect(t.ops!.length).toBe(2);
    expect(t.ops![1]!.error).toMatch(/budget/);
  });

  it('marks ops whose steps were not recorded once the record budget is used up', async () => {
    const t = await traceDesign(TWITTER, meta(twitter), twitter.exampleTestcaseList[0]!, 12);
    expect(t.status).toBe('ok');
    expect(t.steps.length).toBe(12);
    expect(t.ops!.at(-1)!.firstStep).toBeNull();
    expect(plain(t, t.result!)).toEqual([null, null, [5], null, null, [6, 5], null, [5]]); // results still complete
  });

  it('explains a missing class', async () => {
    const t = await traceDesign('class Twit:\n    pass\n', meta(twitter), '["Twitter"]\n[[]]');
    expect(t.status).toBe('exception');
    expect(t.error).toMatch(/No `class Twitter`/);
  });
});

describe('opViews / firstWrongOp / opAtStep', () => {
  it('finds the first wrong op of the buggy LRU against the example output', async () => {
    const { opViews, firstWrongOp, opAtStep } = await import('../src/analysis/ops');
    const { toLeetCode } = await import('../src/ui/format');
    const t = await traceDesign(LRU(true), meta(lru), lru.exampleTestcaseList[0]!);
    const expected = expectedFor(extractExamples(lru.content), [], lru.exampleTestcaseList[0]!);
    const views = opViews(t, toLeetCode, expected);
    expect(views.map((v) => v.label)).toEqual(['LRUCache(2)', 'put(1, 1)', 'put(2, 2)', 'get(1)', 'put(3, 3)', 'get(2)', 'put(4, 4)', 'get(1)', 'get(3)', 'get(4)']);
    expect(views.map((v) => v.ok)).toEqual([true, true, true, true, true, false, true, true, true, true]);
    const wrong = firstWrongOp(views)!;
    expect([wrong.index, wrong.label, wrong.expected, wrong.output]).toEqual([5, 'get(2)', '-1', '2']);
    // Every recorded step maps to the op whose range holds it.
    for (const v of views) {
      expect(opAtStep(views, v.firstStep!)).toBe(v.index);
      expect(opAtStep(views, v.lastStep!)).toBe(v.index);
    }
    expect(opAtStep(views, t.steps.length + 5)).toBe(-1);
  });

  it('has no verdicts without an expected output, and marks a raising op wrong', async () => {
    const { opViews, firstWrongOp } = await import('../src/analysis/ops');
    const { toLeetCode } = await import('../src/ui/format');
    const ok = await traceDesign(LRU(false), meta(lru), lru.exampleTestcaseList[0]!);
    expect(opViews(ok, toLeetCode).every((v) => v.ok === null)).toBe(true);
    const code = py('class S:', '    def __init__(self):', '        self.a = []', '    def pop(self) -> int:', '        return self.a.pop()');
    const m: ProblemMeta = { classname: 'S', methods: [{ name: 'pop', params: [], return: { type: 'integer' } }] };
    const t = await traceDesign(code, m, '["S","pop"]\n[[],[]]');
    expect(firstWrongOp(opViews(t, toLeetCode))?.label).toBe('pop()');
  });
});

describe('Check tab for design problems: judgeOnce and shrinking by op', () => {
  const runner = {
    async run(o: import('../src/tracer/client').RunOptions) {
      const { runDesignSpecs } = await import('./helpers/tracer');
      return { ok: true as const, trace: await runDesignSpecs(o.code, JSON.stringify(o.design), o.recordBudget ?? 0, o.countBudget ?? 300_000), ms: 0 };
    },
  };
  const NO_CONS = { sizes: {}, minSizes: {}, values: {}, boundedBy: {} } as unknown as import('../src/leetcode/constraints').Constraints;

  it('compares per op against a reference class', async () => {
    const { judgeOnce } = await import('../src/tracer/shrinker');
    const j = { code: LRU(true), reference: LRU(false), meta: meta(lru), unordered: false };
    const out = await judgeOnce(runner, j, lru.exampleTestcaseList[0]!);
    expect(out).toEqual({ kind: 'differs', user: [null, null, null, 1, null, 2, null, -1, 3, 4], ref: [null, null, null, 1, null, -1, null, -1, 3, 4] });
  });

  it('shrinks the op sequence to the few ops that still break it', async () => {
    const { shrinkInput } = await import('../src/tracer/shrinker');
    const r = await shrinkInput(runner, {
      code: LRU(true), reference: LRU(false), meta: meta(lru), unordered: false, constraints: NO_CONS, input: lru.exampleTestcaseList[0]!,
    });
    expect(r.stopped).toBe('minimal');
    const [names] = r.best.split('\n');
    // Needs: fill the cache, read the oldest key, insert one more (evicts), read the key that should have gone.
    expect(JSON.parse(names!)).toEqual(['LRUCache', 'put', 'put', 'get', 'put', 'get']);
    expect(r.bestOutcome.kind).toBe('differs');
  });

  it('never drops the constructor', async () => {
    const { designShrinkCandidates } = await import('../src/analysis/shrink');
    for (const c of designShrinkCandidates(['["S","a","b","c"]', '[[1],[2],[3],[4]]'], 1)) {
      expect(JSON.parse(c[0]!)[0]).toBe('S');
      expect(JSON.parse(c[1]!)[0]).toEqual([1]);
    }
    expect([...designShrinkCandidates(['["S","a","b","c"]', '[[1],[2],[3],[4]]'], 1)][0]).toEqual(['["S","a"]', '[[1],[2]]']);
  });
});

describe('Explain prompt and Run splitting for design problems', () => {
  it('lists the ops, flags the first wrong one and centers the trace there', async () => {
    const { buildExplainPrompt } = await import('../src/analysis/explainPrompt');
    const { opViews } = await import('../src/analysis/ops');
    const { toLeetCode } = await import('../src/ui/format');
    const tc = lru.exampleTestcaseList[0]!;
    const t = await traceDesign(LRU(true), meta(lru), tc);
    const expected = '[null, null, null, 1, null, -1, null, -1, 3, 4]';
    const prompt = buildExplainPrompt({ code: LRU(true), input: tc, expected, trace: t, ops: opViews(t, toLeetCode, expected) });
    expect(prompt).toContain('line 1 = operations, line 2 = their arguments');
    expect(prompt).toContain('#6 get(2) -> 2   expected -1  WRONG');
    expect(prompt).toContain('First wrong: op #6 get(2)');
    expect(prompt).toMatch(/">>" marks step #\d+, the end of op #6 get\(2\), the first wrong op/);
  });

  it('splits a Run of design cases two lines at a time', async () => {
    const { splitCases } = await import('../src/leetcode/judge');
    const a = '["S","push"]\n[[],[1]]';
    const b = '["S","pop"]\n[[],[]]';
    expect(splitCases(`${a}\n${b}`, 2)).toEqual([a, b]);
  });
});
