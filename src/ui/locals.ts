// Which locals to show for a frame. `self` is hidden when it's an object without fields;
// its fields are shown as "self.memo", "self.d", ... so they get drawn as structures.
// That covers Solution and design classes (LRUCache, Twitter). Node objects keep `self`
// (a method on a ListNode/TreeNode should still show the node).
import { hasFields, type Heap } from '../shared/heap';
import { isRef, type Value } from '../shared/trace';

const NODE_TYPES = new Set(['ListNode', 'TreeNode', 'Node']);

export function frameLocals(locals: Record<string, Value>, heap: Heap): Record<string, Value> {
  const self = locals.self;
  if (!self || !isRef(self)) return locals;
  const obj = heap[self.ref];
  if (!obj || !hasFields(obj) || NODE_TYPES.has(obj.t)) return locals;
  const { self: _self, ...rest } = locals;
  const fields = Object.fromEntries(Object.entries(obj.fields).map(([k, v]) => [`self.${k}`, v]));
  return { ...fields, ...rest };
}
