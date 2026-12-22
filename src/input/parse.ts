// LeetCode input strings -> typed argument specs, driven by metaData param types.
// The raw JSON text is passed through to Python (json.loads keeps big ints exact);
// here we parse the type and validate the value so errors show up before tracing.

import type { MetaParam } from '../shared/metadata';

export type PrimName = 'integer' | 'long' | 'double' | 'boolean' | 'string' | 'character';

export type TypeNode =
  | { kind: 'prim'; name: PrimName }
  | { kind: 'array'; of: TypeNode }
  | { kind: 'ListNode' }
  | { kind: 'TreeNode' };

export interface ArgSpec {
  name: string;
  type: TypeNode;
  raw: string;
  /** ListNode only: link the tail to node #cyclePos (LeetCode's hidden `pos` input). */
  cyclePos?: number;
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

const PRIM_ALIASES: Record<string, PrimName> = {
  integer: 'integer',
  int: 'integer',
  long: 'long',
  double: 'double',
  float: 'double',
  boolean: 'boolean',
  bool: 'boolean',
  string: 'string',
  character: 'character',
  char: 'character',
};

export function parseType(input: string): ParseResult<TypeNode> {
  const s = input.trim();
  if (s.endsWith('[]')) {
    const inner = parseType(s.slice(0, -2));
    return inner.ok ? { ok: true, value: { kind: 'array', of: inner.value } } : inner;
  }
  const list = /^list<(.+)>$/i.exec(s);
  if (list?.[1]) {
    const inner = parseType(list[1]);
    return inner.ok ? { ok: true, value: { kind: 'array', of: inner.value } } : inner;
  }
  if (s === 'ListNode') return { ok: true, value: { kind: 'ListNode' } };
  if (s === 'TreeNode') return { ok: true, value: { kind: 'TreeNode' } };
  const prim = PRIM_ALIASES[s.toLowerCase()];
  if (prim) return { ok: true, value: { kind: 'prim', name: prim } };
  return { ok: false, error: `Unsupported parameter type "${input}"` };
}

export function typeToString(t: TypeNode): string {
  switch (t.kind) {
    case 'prim':
      return t.name;
    case 'array':
      return `${typeToString(t.of)}[]`;
    default:
      return t.kind;
  }
}

function checkValue(t: TypeNode, v: unknown, path: string): string | null {
  const where = path ? ` at ${path}` : '';
  switch (t.kind) {
    case 'prim':
      switch (t.name) {
        case 'integer':
        case 'long':
          return typeof v === 'number' && Number.isInteger(v) ? null : `expected an integer${where}`;
        case 'double':
          return typeof v === 'number' ? null : `expected a number${where}`;
        case 'boolean':
          return typeof v === 'boolean' ? null : `expected true/false${where}`;
        case 'string':
          return typeof v === 'string' ? null : `expected a quoted string${where}`;
        case 'character':
          return typeof v === 'string' && [...v].length === 1
            ? null
            : `expected a single character like "a"${where}`;
      }
      return null;
    case 'array': {
      if (!Array.isArray(v)) return `expected a list${where}`;
      for (let i = 0; i < v.length; i++) {
        const err = checkValue(t.of, v[i], `${path}[${i}]`);
        if (err) return err;
      }
      return null;
    }
    case 'ListNode': {
      if (!Array.isArray(v)) return `expected a list like [1,2,3] for ListNode${where}`;
      const bad = v.findIndex((x) => typeof x !== 'number');
      return bad < 0 ? null : `ListNode values must be numbers${where}[${bad}]`;
    }
    case 'TreeNode': {
      if (!Array.isArray(v)) return `expected a level-order list like [1,null,2] for TreeNode${where}`;
      const bad = v.findIndex((x) => x !== null && typeof x !== 'number');
      if (bad >= 0) return `TreeNode values must be numbers or null${where}[${bad}]`;
      if (v.length > 0 && v[0] === null) return `TreeNode root cannot be null${where}`;
      return null;
    }
  }
}

export function parseArg(param: MetaParam, raw: string): ParseResult<ArgSpec> {
  const type = parseType(param.type);
  if (!type.ok) return { ok: false, error: `${param.name}: ${type.error}` };
  const text = raw.trim();
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, error: `${param.name}: "${text}" is not valid input` };
  }
  const err = checkValue(type.value, value, '');
  if (err) return { ok: false, error: `${param.name} (${param.type}): ${err}` };
  return { ok: true, value: { name: param.name, type: type.value, raw: text } };
}

/** One test case = one line per parameter, in order (LeetCode's format). */
export function parseTestcase(params: MetaParam[], testcase: string): ParseResult<ArgSpec[]> {
  const lines = testcase.split('\n').filter((l) => l.trim() !== '');
  if (lines.length !== params.length) {
    return {
      ok: false,
      error: `Expected ${params.length} input line(s) (${params.map((p) => p.name).join(', ')}), got ${lines.length}`,
    };
  }
  const args: ArgSpec[] = [];
  for (let i = 0; i < params.length; i++) {
    const r = parseArg(params[i]!, lines[i]!);
    if (!r.ok) return r;
    args.push(r.value);
  }
  return { ok: true, value: args };
}
