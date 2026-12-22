// What kind of picture should a value get? Pure function of (value, heap).
import { deref, hasEntries, hasItems, isListNode, isTreeNode, type Heap } from '../shared/heap';
import { isRef, type Value } from '../shared/trace';

export type Kind =
  | 'scalar'
  | 'string'
  | 'array' // list/tuple of primitives (or mixed)
  | 'matrix' // list of lists of primitives
  | 'deque'
  | 'set'
  | 'dict'
  | 'linkedlist'
  | 'tree'
  | 'truncated'
  | 'object';

export function classify(v: Value, heap: Heap): Kind {
  if (!isRef(v)) return v.t === 'str' ? 'string' : 'scalar';
  const o = heap[v.ref];
  if (!o) return 'object';
  if (o.t === 'truncated') return 'truncated';
  if (isListNode(o)) return 'linkedlist';
  if (isTreeNode(o)) return 'tree';
  if (hasEntries(o)) return 'dict';
  if (hasItems(o)) {
    if (o.t === 'set') return 'set';
    if (o.t === 'deque') return 'deque';
    const rows = o.items.map((x) => deref(x, heap));
    if (o.items.length > 0 && rows.every((r) => r && hasItems(r) && r.t !== 'set' && r.items.every((c) => !isRef(c)))) {
      return 'matrix';
    }
    return 'array';
  }
  return 'object';
}
