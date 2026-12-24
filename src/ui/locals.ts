// Which locals to show for a frame. `self` is hidden when it's an object without fields;
// its fields are shown as "self.memo", "self.d", ... so they get drawn as structures.
// That covers Solution and design classes (LRUCache, Twitter). Node objects keep `self`
// (a method on a ListNode/TreeNode should still show the node).
import { hasFields, type Heap } from '../shared/heap';
import { isRef, type Value } from '../shared/trace';

const NODE_TYPES = new Set(['ListNode', 'TreeNode', 'Node']);

export function frameLocals(locals: Record<string, Value>, heap: Heap): Record<string, Value> {
  // Python's `self`, JavaScript's `this`.
  const key = 'self' in locals ? 'self' : 'this' in locals ? 'this' : null;
  const self = key ? locals[key] : undefined;
  if (!key || !self || !isRef(self)) return locals;
  const obj = heap[self.ref];
  if (!obj || !hasFields(obj) || NODE_TYPES.has(obj.t)) return locals;
  const { [key]: _self, ...rest } = locals;
  const fields = Object.fromEntries(Object.entries(obj.fields).map(([k, v]) => [`${key}.${k}`, v]));
  return { ...fields, ...rest };
}
