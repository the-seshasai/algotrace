// Pure helpers to turn trace Values into text. No React here.
import { isRef, type HeapObj, type PrimValue, type Value } from '../shared/trace';

export type Heap = Record<string, HeapObj>;

export function primText(p: PrimValue): string {
  switch (p.t) {
    case 'none':
      return 'None';
    case 'bool':
      return p.v ? 'True' : 'False';
    case 'str':
      return JSON.stringify(p.v);
    default:
      return String(p.v);
  }
}

function hasFields(o: HeapObj): o is { t: string; fields: Record<string, Value> } {
  return 'fields' in o;
}
function hasItems(o: HeapObj): o is { t: 'list' | 'tuple' | 'set'; items: Value[] } {
  return 'items' in o;
}
function hasEntries(o: HeapObj): o is { t: 'dict'; entries: [Value, Value][] } {
  return 'entries' in o;
}

/** Short one-line Python-ish preview, e.g. `[2, 7, 11]`, `{2: 0}`, `ListNode(1) → 2 → 3`. */
export function preview(v: Value, heap: Heap, depth = 0, seen: Set<string> = new Set()): string {
  if (!isRef(v)) return primText(v);
  const o = heap[v.ref];
  if (!o) return '…';
  if (seen.has(v.ref)) return '↺';
  if (depth > 3) return '…';
  seen = new Set(seen).add(v.ref);
  if (o.t === 'truncated' && 'size' in o) return `<${o.size} items, truncated>`;
  if (hasItems(o)) {
    const inner = o.items.map((x) => preview(x, heap, depth + 1, seen)).join(', ');
    return o.t === 'tuple' ? `(${inner})` : o.t === 'set' ? `{${inner}}` : `[${inner}]`;
  }
  if (hasEntries(o)) {
    return `{${o.entries.map(([k, x]) => `${preview(k, heap, depth + 1, seen)}: ${preview(x, heap, depth + 1, seen)}`).join(', ')}}`;
  }
  if (hasFields(o)) {
    if (o.t === 'ListNode') return listChain(v, heap).text;
    const val = o.fields.val;
    if (val && !isRef(val)) return `${o.t}(${primText(val)})`;
    return `${o.t}`;
  }
  return o.t;
}

/** Walks a ListNode chain: "1 → 2 → 3" (with ↺ for a cycle). */
export function listChain(v: Value, heap: Heap, limit = 50): { text: string; values: string[]; cycle: boolean } {
  const values: string[] = [];
  const seen = new Set<string>();
  let cur: Value | undefined = v;
  let cycle = false;
  while (cur && isRef(cur) && values.length < limit) {
    if (seen.has(cur.ref)) {
      cycle = true;
      break;
    }
    seen.add(cur.ref);
    const node: HeapObj | undefined = heap[cur.ref];
    if (!node || !hasFields(node)) break;
    const val = node.fields.val;
    values.push(val ? preview(val, heap, 3) : '?');
    cur = node.fields.next;
  }
  const more = cur && isRef(cur) && !cycle ? ' → …' : '';
  return { text: values.join(' → ') + (cycle ? ' → ↺' : more), values, cycle };
}

/** LeetCode's output format: lists as JSON, ListNode as [..], TreeNode as level-order. */
export function toLeetCode(v: Value, heap: Heap): string {
  if (!isRef(v)) {
    if (v.t === 'none') return 'null';
    if (v.t === 'bool') return v.v ? 'true' : 'false';
    if (v.t === 'str') return JSON.stringify(v.v);
    return String(v.v);
  }
  const o = heap[v.ref];
  if (!o) return '?';
  if (hasItems(o)) return `[${o.items.map((x) => toLeetCode(x, heap)).join(',')}]`;
  if (hasEntries(o)) return `{${o.entries.map(([k, x]) => `${toLeetCode(k, heap)}:${toLeetCode(x, heap)}`).join(',')}}`;
  if (hasFields(o) && o.t === 'ListNode') {
    const out: string[] = [];
    const seen = new Set<string>();
    let cur: Value | undefined = v;
    while (cur && isRef(cur) && !seen.has(cur.ref)) {
      seen.add(cur.ref);
      const n: HeapObj | undefined = heap[cur.ref];
      if (!n || !hasFields(n) || !n.fields.val) break;
      out.push(toLeetCode(n.fields.val, heap));
      cur = n.fields.next;
    }
    return `[${out.join(',')}]`;
  }
  if (hasFields(o) && o.t === 'TreeNode') {
    const out: string[] = [];
    const queue: (Value | undefined)[] = [v];
    for (let qi = 0; qi < queue.length && qi < 10_000; qi++) {
      const cur = queue[qi];
      const n = cur && isRef(cur) ? heap[cur.ref] : undefined;
      if (!n || !hasFields(n) || !n.fields.val) {
        out.push('null');
        continue;
      }
      out.push(toLeetCode(n.fields.val, heap));
      queue.push(n.fields.left, n.fields.right);
    }
    while (out.at(-1) === 'null') out.pop();
    return `[${out.join(',')}]`;
  }
  return preview(v, heap);
}

/** Loose equality of two LeetCode-format strings (ignores whitespace). */
export function sameOutput(a: string, b: string): boolean {
  return a.replace(/\s+/g, '') === b.replace(/\s+/g, '');
}
