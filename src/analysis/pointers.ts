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

/** variable name -> names of the sequences the code indexes with it. */
export type IndexUsage = Map<string, Set<string>>;

const NOT_VARS = new Set(['len', 'range', 'enumerate', 'min', 'max', 'abs', 'sum', 'int', 'str', 'True', 'False', 'None',
  'and', 'or', 'not', 'in', 'is', 'if', 'else', 'for', 'lambda']);

/** Blank out comments and string literals so they can't look like code. */
function codeOnly(src: string): string {
  return src.replace(/("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|#[^\n]*)/g, (m) =>
    m.replace(/[^\n]/g, ' '),
  );
}

function addUse(out: IndexUsage, v: string, seq: string): void {
  if (NOT_VARS.has(v) || v === seq) return;
  const set = out.get(v) ?? new Set<string>();
  set.add(seq);
  out.set(v, set);
}

/**
 * Which variables the code uses as indexes, and into what: `nums[write]`, `s[i + 1]`, `a[lo:hi]`,
 * `self.dp[n]`, `for k in range(len(arr))`, `for i, x in enumerate(nums)`. Reads the source only,
 * so a pointer gets its arrow whatever it is called. In `grid[r][c]` only `r` counts (it indexes
 * `grid`; `c` indexes a row).
 */
export function indexUsage(code: string): IndexUsage {
  const src = codeOnly(code);
  const out: IndexUsage = new Map();
  const ident = /[A-Za-z_][\w.]*/y;
  for (let i = 0; i < src.length; i++) {
    if (!/[A-Za-z_]/.test(src[i]!) || (i > 0 && /[\w.]/.test(src[i - 1]!))) continue;
    ident.lastIndex = i;
    const m = ident.exec(src);
    if (!m) continue;
    const seq = m[0];
    let j = i + seq.length;
    while (src[j] === ' ') j++;
    if (src[j] !== '[') continue;
    // Matching bracket.
    let depth = 0;
    let k = j;
    for (; k < src.length; k++) {
      if (src[k] === '[') depth++;
      else if (src[k] === ']' && --depth === 0) break;
    }
    const inner = src.slice(j + 1, k);
    // Identifiers at the top level of the subscript (not ones that are themselves indexed or called).
    const flat = inner.replace(/\[[^\]]*\]|\([^)]*\)/g, (s) => ' '.repeat(s.length));
    for (const v of flat.matchAll(/(?<![\w.])([A-Za-z_]\w*)(?![\w.]*\s*[[(])/g)) addUse(out, v[1]!, seq);
    i = j; // keep scanning inside the subscript for nested ones
  }
  for (const m of src.matchAll(/\bfor\s+([A-Za-z_]\w*)\s+in\s+range\(([^\n]*?)\)\s*:/g)) {
    for (const l of m[2]!.matchAll(/\blen\(\s*([A-Za-z_][\w.]*)\s*\)/g)) addUse(out, m[1]!, l[1]!);
  }
  for (const m of src.matchAll(/\bfor\s+\(?\s*([A-Za-z_]\w*)\s*,[^\n]*?\bin\s+enumerate\(\s*([A-Za-z_][\w.]*)/g)) {
    addUse(out, m[1]!, m[2]!);
  }
  return out;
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
 * An int local the code indexes a sequence with (see `indexUsage`) goes under that sequence,
 * whatever its name. Otherwise a pointer-like name (`i`, `lo`, `right`...) attaches to the
 * longest sequence it is a valid index for (0..len), so `i` goes to `nums`, not a 3-element `triplet`.
 */
export function indexPointers(
  locals: Record<string, Value>,
  heap: Heap,
  usage: IndexUsage = new Map(),
): Map<string, IndexPointer[]> {
  const seqs = Object.entries(locals)
    .map(([name, v]) => ({ name, len: seqLength(v, heap) }))
    .filter((s): s is { name: string; len: number } => s.len !== null && s.len > 0);
  const out = new Map<string, IndexPointer[]>();
  const add = (seq: string, p: IndexPointer) => {
    const list = out.get(seq) ?? [];
    list.push(p);
    out.set(seq, list);
  };
  for (const [name, v] of Object.entries(locals)) {
    if (isRef(v) || v.t !== 'int') continue;
    const index = v.v as number;
    const fitsIndex = (s: { len: number }) => index >= 0 && index <= s.len;
    const used = usage.get(name);
    const indexed = used ? seqs.filter((s) => used.has(s.name)) : [];
    if (indexed.length > 0) {
      for (const s of indexed.filter(fitsIndex)) add(s.name, { name, index });
      continue;
    }
    if (!looksLikeIndexName(name)) continue;
    const fits = seqs.filter(fitsIndex);
    if (fits.length === 0) continue;
    const longest = Math.max(...fits.map((s) => s.len));
    for (const s of fits.filter((f) => f.len === longest)) add(s.name, { name, index });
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
