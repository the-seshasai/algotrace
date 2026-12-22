// Which int locals are "pointers" into an array/string, and which locals point at nodes. Pure.
import { deref, hasItems, isListNode, isTreeNode, type Heap } from '../shared/heap';
import { isRef, type Value } from '../shared/trace';

const INDEX_NAMES = new Set([
  'i', 'j', 'k', 'l', 'r', 'lo', 'hi', 'low', 'high', 'left', 'right', 'mid',
  'start', 'end', 'slow', 'fast', 'p', 'q', 'p1', 'p2', 'ptr', 'idx', 'index', 'begin', 'last', 'first',
]);

export function looksLikeIndexName(name: string): boolean {
  return INDEX_NAMES.has(name) || INDEX_NAMES.has(name.toLowerCase().replace(/\d+$/, ''));
}

export interface IndexPointer {
  name: string;
  index: number; // may equal length (one past the end)
}

/** Length of an array-like value (list/tuple/deque or string), or null. */
export function seqLength(v: Value, heap: Heap): number | null {
  if (!isRef(v)) return v.t === 'str' ? String(v.v).length : null;
  const o = heap[v.ref];
  return o && hasItems(o) && o.t !== 'set' ? o.items.length : null;
}

/**
 * For each array/string local, the index pointers drawn under it.
 * A pointer attaches to the longest sequence it is a valid index for (0..len),
 * so `i` goes to `nums`, not to a 3-element `triplet`.
 */
export function indexPointers(locals: Record<string, Value>, heap: Heap): Map<string, IndexPointer[]> {
  const seqs = Object.entries(locals)
    .map(([name, v]) => ({ name, len: seqLength(v, heap) }))
    .filter((s): s is { name: string; len: number } => s.len !== null && s.len > 0);
  const out = new Map<string, IndexPointer[]>();
  for (const [name, v] of Object.entries(locals)) {
    if (isRef(v) || v.t !== 'int' || !looksLikeIndexName(name)) continue;
    const index = v.v as number;
    const fits = seqs.filter((s) => index >= 0 && index <= s.len);
    if (fits.length === 0) continue;
    const longest = Math.max(...fits.map((s) => s.len));
    for (const s of fits.filter((f) => f.len === longest)) {
      const list = out.get(s.name) ?? [];
      list.push({ name, index });
      out.set(s.name, list);
    }
  }
  return out;
}

/** ref -> names of locals pointing at that ListNode/TreeNode (e.g. "cur", "prev"). */
export function nodeLabels(locals: Record<string, Value>, heap: Heap, prefix = ''): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [name, v] of Object.entries(locals)) {
    const o = deref(v, heap);
    if (!isRef(v) || !(isListNode(o) || isTreeNode(o))) continue;
    const list = out.get(v.ref) ?? [];
    list.push(prefix + name);
    out.set(v.ref, list);
  }
  return out;
}
