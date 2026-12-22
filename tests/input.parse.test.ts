import { describe, expect, it } from 'vitest';
import { parseArg, parseTestcase, parseType, typeToString } from '../src/input/parse';
import { describedInputToTestcase, expectedFor, extractExamples, extractExpectedOutputs } from '../src/leetcode/examples';
import { toTraceLanguage } from '../src/leetcode/language';
import { slugFromPath } from '../src/leetcode/slug';

describe('parseType', () => {
  it.each([
    ['integer', 'integer'],
    ['long', 'long'],
    ['double', 'double'],
    ['boolean', 'boolean'],
    ['string', 'string'],
    ['character', 'character'],
    ['integer[]', 'integer[]'],
    ['integer[][]', 'integer[][]'],
    ['character[][]', 'character[][]'],
    ['string[]', 'string[]'],
    ['list<integer>', 'integer[]'],
    ['list<list<integer>>', 'integer[][]'],
    ['list<string>', 'string[]'],
    ['ListNode', 'ListNode'],
    ['TreeNode', 'TreeNode'],
    ['ListNode[]', 'ListNode[]'],
  ])('%s', (input, out) => {
    const r = parseType(input);
    expect(r.ok).toBe(true);
    if (r.ok) expect(typeToString(r.value)).toBe(out);
  });

  it('rejects unknown types', () => {
    const r = parseType('Employee');
    expect(r.ok).toBe(false);
  });
});

describe('parseArg', () => {
  const arg = (type: string, raw: string) => parseArg({ name: 'x', type }, raw);

  it('accepts valid values and keeps the raw text', () => {
    const r = arg('integer[]', ' [2,7,11,15] ');
    expect(r).toEqual({
      ok: true,
      value: { name: 'x', type: { kind: 'array', of: { kind: 'prim', name: 'integer' } }, raw: '[2,7,11,15]' },
    });
  });

  it.each([
    ['integer', '9'],
    ['integer', '-3'],
    ['long', '9223372036854775807'],
    ['double', '2.5'],
    ['double', '3'],
    ['boolean', 'true'],
    ['string', '"abc"'],
    ['string', '""'],
    ['character', '"a"'],
    ['integer[]', '[]'],
    ['integer[][]', '[[1,2],[2,3]]'],
    ['character[][]', '[["1","0"],["0","1"]]'],
    ['string[]', '["eat","tea"]'],
    ['ListNode', '[1,2,3]'],
    ['ListNode', '[]'],
    ['TreeNode', '[3,9,20,null,null,15,7]'],
    ['TreeNode', '[]'],
    ['ListNode[]', '[[1,4,5],[1,3,4],[2,6]]'],
  ])('%s %s', (type, raw) => {
    expect(arg(type, raw).ok).toBe(true);
  });

  it.each([
    ['integer', '1.5', 'expected an integer'],
    ['integer', '"1"', 'expected an integer'],
    ['integer[]', '[1,"a"]', 'expected an integer at [1]'],
    ['integer[][]', '[[1],[2,null]]', 'expected an integer at [1][1]'],
    ['string', 'abc', 'not valid input'],
    ['character', '"ab"', 'single character'],
    ['boolean', '1', 'true/false'],
    ['ListNode', '[1,null]', 'ListNode values must be numbers'],
    ['TreeNode', '[null,1]', 'root cannot be null'],
    ['TreeNode', '5', 'level-order list'],
  ])('%s %s -> error', (type, raw, msg) => {
    const r = arg(type, raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(msg);
  });
});

describe('parseTestcase', () => {
  const params = [
    { name: 'nums', type: 'integer[]' },
    { name: 'target', type: 'integer' },
  ];
  it('splits one line per param', () => {
    const r = parseTestcase(params, '[2,7,11,15]\n9');
    expect(r.ok && r.value.map((a) => a.raw)).toEqual(['[2,7,11,15]', '9']);
  });
  it('ignores blank lines', () => {
    expect(parseTestcase(params, '\n[2,7]\n\n9\n').ok).toBe(true);
  });
  it('reports a wrong line count', () => {
    const r = parseTestcase(params, '[2,7,11,15]');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('Expected 2 input line(s)');
  });
});

describe('LeetCode helpers', () => {
  it('slugFromPath', () => {
    expect(slugFromPath('/problems/two-sum/description/')).toBe('two-sum');
    expect(slugFromPath('/problems/reverse-linked-list/')).toBe('reverse-linked-list');
    expect(slugFromPath('/contest/')).toBeNull();
  });

  it('extractExpectedOutputs: classic <pre> format', () => {
    const html =
      '<pre><strong>Input:</strong> nums = [2,7,11,15], target = 9\n<strong>Output:</strong> [0,1]\n<strong>Explanation:</strong> ...</pre>' +
      '<pre><strong>Input:</strong> s = &quot;ab&quot;\n<strong>Output:</strong> &quot;ba&quot;</pre>';
    expect(extractExpectedOutputs(html)).toEqual(['[0,1]', '"ba"']);
  });

  it('extractExpectedOutputs: example-block format', () => {
    const html =
      '<div class="example-block"><p><strong>Input:</strong> <span class="example-io">head = [1,2,3]</span></p>' +
      '<p><strong>Output:</strong> <span class="example-io">[3,2,1]</span></p></div>';
    expect(extractExpectedOutputs(html)).toEqual(['[3,2,1]']);
  });
});

describe('toTraceLanguage', () => {
  it('maps LeetCode Monaco ids', () => {
    expect(toTraceLanguage('python3')).toBe('python'); // what LeetCode reports for Python3
    expect(toTraceLanguage('python')).toBe('python');
    expect(toTraceLanguage('javascript')).toBe('javascript');
    expect(toTraceLanguage('rust')).toBeNull();
    expect(toTraceLanguage(null)).toBeNull();
  });
});

describe('expected outputs are matched to inputs by content, not position', () => {
  // Real structure of Count and Say's description (leetcode.com, 2026-12-22). Its
  // exampleTestcaseList is ["1","4"], the reverse of the description's order.
  const COUNT_AND_SAY =
    '<p><strong class="example">Example 1:</strong></p>\n<div class="example-block">\n' +
    '<p><strong>Input:</strong> <span class="example-io">n = 4</span></p>\n\n' +
    '<p><strong>Output:</strong> <span class="example-io">&quot;1211&quot;</span></p>\n\n' +
    '<p><strong>Explanation:</strong></p>\n<pre>\ncountAndSay(1) = &quot;1&quot;\ncountAndSay(4) = RLE of &quot;21&quot; = &quot;1211&quot;\n</pre>\n</div>\n' +
    '<p><strong class="example">Example 2:</strong></p>\n<div class="example-block">\n' +
    '<p><strong>Input:</strong> <span class="example-io">n = 1</span></p>\n\n' +
    '<p><strong>Output:</strong> <span class="example-io">&quot;1&quot;</span></p>\n</div>';

  it('Count and Say: input 4 -> "1211", input 1 -> "1" (the reported bug)', () => {
    const ex = extractExamples(COUNT_AND_SAY);
    expect(ex).toEqual([
      { input: 'n = 4', output: '"1211"' },
      { input: 'n = 1', output: '"1"' },
    ]);
    expect(expectedFor(ex, ['n'], '4')).toBe('"1211"');
    expect(expectedFor(ex, ['n'], '1')).toBe('"1"');
    expect(expectedFor(ex, ['n'], '5')).toBeUndefined(); // not an example: show nothing, never a wrong value
  });

  it('multi-parameter inputs, spacing differences, classic <pre> format', () => {
    const html =
      '<pre><strong>Input:</strong> nums = [2, 7, 11, 15], target = 9\n<strong>Output:</strong> [0,1]\n</pre>' +
      '<pre><strong>Input:</strong> nums = [3,2,4], target = 6\n<strong>Output:</strong> [1,2]</pre>';
    const ex = extractExamples(html);
    expect(expectedFor(ex, ['nums', 'target'], '[3,2,4]\n6')).toBe('[1,2]');
    expect(expectedFor(ex, ['nums', 'target'], '[2,7,11,15]\n9')).toBe('[0,1]');
  });

  it('turns described inputs into test cases', () => {
    expect(describedInputToTestcase('head = [3,2,0,-4], pos = 1', ['head', 'pos'])).toBe('[3,2,0,-4]\n1');
    expect(describedInputToTestcase('s = "a, b = c", k = 2', ['s', 'k'])).toBe('"a, b = c"\n2');
    expect(describedInputToTestcase('[1,2,3]', ['nums'])).toBe('[1,2,3]');
    expect(describedInputToTestcase('x = 1', ['nums', 'target'])).toBeNull();
  });

  it('an Explanation line with "Output:"-like text before any Input is ignored', () => {
    expect(extractExamples('<p>Output: nothing</p><pre>Input: n = 2\nOutput: 1</pre>')).toEqual([{ input: 'n = 2', output: '1' }]);
  });
});
