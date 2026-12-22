import { describe, expect, it } from 'vitest';
import { toCallArgs } from '../src/input/manual';
import { parseTestcase } from '../src/input/parse';
import { classify } from '../src/analysis/classify';
import { cycleEntry } from '../src/ui/layout/listLayout';
import { fixture, py, trace } from './helpers/tracer';
import { loadPyodide } from 'pyodide';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './helpers/tracer';

// Real metaData from leetcode.com for 141 (fetched 2026-12-22).
const META_141 = {
  name: 'hasCycle',
  params: [
    { name: 'head', type: 'ListNode' },
    { name: 'pos', type: 'integer' },
  ],
  return: { type: 'boolean' },
  manual: true,
};

const HAS_CYCLE = py(
  'class Solution:',
  '    def hasCycle(self, head: Optional[ListNode]) -> bool:',
  '        slow = fast = head',
  '        while fast and fast.next:',
  '            slow = slow.next',
  '            fast = fast.next.next',
  '            if slow is fast:',
  '                return True',
  '        return False',
);

async function run141(input: string) {
  const parsed = parseTestcase(META_141.params, input);
  if (!parsed.ok) throw new Error(parsed.error);
  const args = toCallArgs(META_141, parsed.value);
  const py = await loadPyodide({ stdout: () => {}, stderr: () => {} });
  py.runPython(readFileSync(join(root, 'src', 'tracer', 'harness.py'), 'utf8'));
  const run = py.globals.get('run') as (c: string, m: string, a: string, rb: number, cb: number) => string;
  return { args, t: JSON.parse(run(HAS_CYCLE, 'hasCycle', JSON.stringify(args), 50_000, 5_000_000)) };
}

describe('manual problems (141 Linked List Cycle)', () => {
  it('drops pos from the call and puts it on the ListNode', () => {
    const parsed = parseTestcase(META_141.params, '[3,2,0,-4]\n1');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const args = toCallArgs(META_141, parsed.value);
    expect(args).toHaveLength(1);
    expect(args[0]).toMatchObject({ name: 'head', cyclePos: 1 });
  });

  it('leaves non-manual problems alone', () => {
    const parsed = parseTestcase(META_141.params, '[1]\n-1');
    if (!parsed.ok) throw new Error();
    expect(toCallArgs({ ...META_141, manual: false }, parsed.value)).toHaveLength(2);
  });

  it.each([
    ['[3,2,0,-4]\n1', true],
    ['[1,2]\n0', true],
    ['[1]\n-1', false],
  ])('%j -> %s, with the cycle in the trace', async (input, expected) => {
    const { t } = await run141(input);
    expect(t.status).toBe('ok');
    expect(t.result).toEqual({ t: 'bool', v: expected });
    const s0 = t.steps[0];
    const head = s0.stack[0].locals.head;
    expect(classify(head, s0.heap)).toBe('linkedlist');
    expect(cycleEntry(head.ref, s0.heap) !== null).toBe(expected);
  });
});

describe('arity check', () => {
  it('explains a mismatch instead of a raw TypeError', async () => {
    const t = await trace(fixture('two_sum.py'), 'twoSum', [{ name: 'nums', type: 'integer[]' }], '[1,2]');
    expect(t.status).toBe('exception');
    expect(t.error).toContain('takes 2 argument(s) but the input has 1 line(s)');
  });
});
