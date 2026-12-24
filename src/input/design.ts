// Design problems (e.g. 355 Design Twitter): the test case is two lines,
//   ["Twitter","postTweet","getNewsFeed",...]   <- class name, then method names
//   [[],[1,5],[1],...]                           <- constructor args, then each call's args
// Each argument is typed by that method's metaData params. Pure.
import { designCtorParams, type MetaParam, type ProblemMeta } from '../shared/metadata';
import { parseArg, type ArgSpec, type ParseResult } from './parse';

export interface DesignOp {
  name: string;
  args: ArgSpec[];
}

export interface DesignCall {
  classname: string;
  ctor: ArgSpec[];
  ops: DesignOp[]; // the method calls, after the constructor
}

function parseLine(line: string, what: string): ParseResult<unknown[]> {
  try {
    const v: unknown = JSON.parse(line);
    return Array.isArray(v) ? { ok: true, value: v } : { ok: false, error: `${what} must be a list` };
  } catch {
    return { ok: false, error: `${what} is not a valid list` };
  }
}

function parseArgs(params: MetaParam[], values: unknown, label: string): ParseResult<ArgSpec[]> {
  if (!Array.isArray(values)) return { ok: false, error: `${label}: arguments must be a list like [1, 2]` };
  if (values.length !== params.length) {
    const names = params.map((p) => p.name).join(', ') || 'none';
    return { ok: false, error: `${label} takes ${params.length} argument(s) (${names}), got ${values.length}` };
  }
  const out: ArgSpec[] = [];
  for (let i = 0; i < params.length; i++) {
    const r = parseArg(params[i]!, JSON.stringify(values[i]));
    if (!r.ok) return { ok: false, error: `${label}: ${r.error}` };
    out.push(r.value);
  }
  return { ok: true, value: out };
}

/** Parse a two-line design test case using the problem's metaData. */
export function parseDesign(meta: ProblemMeta & { classname: string }, testcase: string): ParseResult<DesignCall> {
  const lines = testcase.split('\n').filter((l) => l.trim() !== '');
  if (lines.length !== 2) {
    return { ok: false, error: `A ${meta.classname} test case is 2 lines: the operations, then their arguments (got ${lines.length})` };
  }
  const names = parseLine(lines[0]!, 'The first line (operations)');
  if (!names.ok) return names;
  const argLists = parseLine(lines[1]!, 'The second line (arguments)');
  if (!argLists.ok) return argLists;
  if (names.value.length !== argLists.value.length) {
    return { ok: false, error: `${names.value.length} operations but ${argLists.value.length} argument lists` };
  }
  if (names.value.length === 0 || names.value[0] !== meta.classname) {
    return { ok: false, error: `The first operation must be "${meta.classname}" (the constructor)` };
  }
  const methods = new Map((meta.methods ?? []).map((m) => [m.name, m]));
  const ctor = parseArgs(designCtorParams(meta), argLists.value[0], meta.classname);
  if (!ctor.ok) return ctor;
  const ops: DesignOp[] = [];
  for (let i = 1; i < names.value.length; i++) {
    const name = names.value[i];
    const m = typeof name === 'string' ? methods.get(name) : undefined;
    if (!m) return { ok: false, error: `Operation #${i + 1} "${String(name)}" is not a method of ${meta.classname}` };
    const args = parseArgs(m.params, argLists.value[i], `#${i + 1} ${m.name}`);
    if (!args.ok) return args;
    ops.push({ name: m.name, args: args.value });
  }
  return { ok: true, value: { classname: meta.classname, ctor: ctor.value, ops } };
}

/** Back to LeetCode's two-line text (used by shrinking and "Copy for LeetCode"). */
export function designToTestcase(call: DesignCall): string {
  const names = [call.classname, ...call.ops.map((o) => o.name)];
  const args = [call.ctor, ...call.ops.map((o) => o.args)].map((a) => `[${a.map((x) => x.raw).join(',')}]`);
  return `${JSON.stringify(names)}\n[${args.join(',')}]`;
}

/** "getNewsFeed(1)", "LRUCache(2)". */
export function opLabel(name: string, args: ArgSpec[]): string {
  return `${name}(${args.map((a) => a.raw).join(', ')})`;
}
