import { describe, expect, it } from 'vitest';
import { parsePyLiteral, plainEqual, showPlain, toPlain } from '../src/analysis/values';
import { describesAnyOrder } from '../src/leetcode/examples';
import type { Heap } from '../src/shared/heap';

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
