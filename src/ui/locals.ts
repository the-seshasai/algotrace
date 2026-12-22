// Which locals to show for a frame. `self` is hidden when it's an empty Solution;
// when it has fields (e.g. self.memo) they are shown as "self.memo".
import { hasFields, type Heap } from '../shared/heap';
import { isRef, type Value } from '../shared/trace';

export function frameLocals(locals: Record<string, Value>, heap: Heap): Record<string, Value> {
  const self = locals.self;
  if (!self || !isRef(self)) return locals;
  const obj = heap[self.ref];
  if (!obj || !hasFields(obj) || obj.t !== 'Solution') return locals;
  const { self: _self, ...rest } = locals;
  const fields = Object.fromEntries(Object.entries(obj.fields).map(([k, v]) => [`self.${k}`, v]));
  return { ...fields, ...rest };
}
