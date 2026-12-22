// Type guards and small lookups over HeapObj. Shared by analysis and UI.
import { isRef, type HeapObj, type Value } from './trace';

export type Heap = Record<string, HeapObj>;
export type FieldsObj = { t: string; fields: Record<string, Value> };
export type ItemsObj = { t: 'list' | 'tuple' | 'set' | 'deque'; items: Value[] };
export type DictObj = { t: 'dict'; entries: [Value, Value][] };

export function hasFields(o: HeapObj): o is FieldsObj {
  return 'fields' in o;
}
export function hasItems(o: HeapObj): o is ItemsObj {
  return 'items' in o;
}
export function hasEntries(o: HeapObj): o is DictObj {
  return 'entries' in o;
}

export function isListNode(o: HeapObj | undefined): o is FieldsObj {
  return !!o && hasFields(o) && (o.t === 'ListNode' || ('val' in o.fields && 'next' in o.fields && !('left' in o.fields)));
}
export function isTreeNode(o: HeapObj | undefined): o is FieldsObj {
  return !!o && hasFields(o) && (o.t === 'TreeNode' || ('val' in o.fields && 'left' in o.fields && 'right' in o.fields));
}

/** The heap object a value points to, if any. */
export function deref(v: Value | undefined, heap: Heap): HeapObj | undefined {
  return v && isRef(v) ? heap[v.ref] : undefined;
}

/** Ref id of a value, or null for primitives. */
export function refOf(v: Value | undefined): string | null {
  return v && isRef(v) ? v.ref : null;
}
