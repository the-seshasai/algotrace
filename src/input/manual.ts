// LeetCode "manual" problems: some metaData params are inputs for LeetCode's own driver,
// not arguments of the method. Turn those into build instructions for the harness.
//
// Known shape (confirmed on 141 Linked List Cycle, 142 uses the same):
//   params: [{head: ListNode}, {pos: integer}], manual: true
//   -> call hasCycle(head) with the tail linked to node #pos (pos = -1: no cycle).
import type { ProblemMeta } from '../shared/metadata';
import type { ArgSpec } from './parse';

export function toCallArgs(meta: ProblemMeta, args: ArgSpec[]): ArgSpec[] {
  if (!meta.manual) return args;
  const posIdx = args.findIndex((a) => a.name === 'pos' && a.type.kind === 'prim' && a.type.name === 'integer');
  const listIdx = args.findIndex((a) => a.type.kind === 'ListNode');
  if (posIdx < 0 || listIdx < 0) return args;
  const pos = Number(args[posIdx]!.raw);
  return args
    .map((a, i) => (i === listIdx ? { ...a, cyclePos: pos } : a))
    .filter((_, i) => i !== posIdx);
}
