// A plain, comparable form of trace values and of Python literals the user types. Pure.
//   numbers/strings/bools/null as JSON; list/tuple/deque -> array; ListNode -> array of
//   vals; TreeNode -> LeetCode level order; set -> {$set: sorted}; dict -> {$dict: sorted
//   [k, v]}; other objects -> {$obj: type, fields}; truncated -> {$truncated: size}.
import { isJsDisplay } from '../shared/display';
import { hasEntries, hasFields, hasItems, isListNode, isTreeNode, type Heap } from '../shared/heap';
import { isRef, type Value } from '../shared/trace';

export type Plain =
  | number
  | string
  | boolean
  | null
  | Plain[]
  | { $set: Plain[] }
  | { $dict: [Plain, Plain][] }
  | { $obj: string; fields: Record<string, Plain> }
  | { $float: string }
  | { $truncated: number }
  | { $cycle: true };

export function canon(x: Plain): string {
  return JSON.stringify(x);
}
const byCanon = (a: Plain, b: Plain) => (canon(a) < canon(b) ? -1 : canon(a) > canon(b) ? 1 : 0);

function prim(v: Exclude<Value, { ref: string }>): Plain {
  if (v.t === 'none') return null;
  if (v.t === 'float' && typeof v.v === 'string') return { $float: v.v }; // inf / -inf / nan
  return v.v as Plain;
}

export function toPlain(v: Value, heap: Heap, seen: Set<string> = new Set()): Plain {
  if (!isRef(v)) return prim(v);
  const o = heap[v.ref];
  if (!o) return null;
  if (seen.has(v.ref)) return { $cycle: true };
  if (o.t === 'truncated' && 'size' in o) return { $truncated: o.size };
  if (isListNode(o)) {
    const out: Plain[] = [];
    const walked = new Set<string>();
    let cur: Value | undefined = v;
    while (cur && isRef(cur)) {
      if (walked.has(cur.ref)) {
        out.push({ $cycle: true });
        break;
      }
      walked.add(cur.ref);
      const n: typeof o | undefined = heap[cur.ref] as typeof o | undefined;
      if (!n || !isListNode(n)) break;
      out.push(n.fields.val ? toPlain(n.fields.val, heap) : null);
      cur = n.fields.next;
    }
    return out;
  }
  if (isTreeNode(o)) {
    const out: Plain[] = [];
    const queue: (Value | undefined)[] = [v];
    const walked = new Set<string>();
    for (let qi = 0; qi < queue.length && qi < 20_000; qi++) {
      const cur = queue[qi];
      const n = cur && isRef(cur) ? heap[cur.ref] : undefined;
      if (!n || !isTreeNode(n) || walked.has((cur as { ref: string }).ref)) {
        out.push(null);
        continue;
      }
      walked.add((cur as { ref: string }).ref);
      out.push(n.fields.val ? toPlain(n.fields.val, heap) : null);
      queue.push(n.fields.left, n.fields.right);
    }
    while (out.length && out.at(-1) === null) out.pop();
    return out;
  }
  const inner = new Set(seen).add(v.ref);
  if (hasItems(o)) {
    const items = o.items.map((x) => toPlain(x, heap, inner));
    return o.t === 'set' ? { $set: items.sort(byCanon) } : items;
  }
  if (hasEntries(o)) {
    return { $dict: o.entries.map(([k, x]) => [toPlain(k, heap, inner), toPlain(x, heap, inner)] as [Plain, Plain]).sort((a, b) => byCanon(a[0], b[0])) };
  }
  if (hasFields(o)) {
    const fields: Record<string, Plain> = {};
    for (const k of Object.keys(o.fields).sort()) fields[k] = toPlain(o.fields[k]!, heap, inner);
    return { $obj: o.t, fields };
  }
  return null;
}

// ---- Python literal parser (what the user types as an expected value) ----

export class LiteralError extends Error {}

export function parsePyLiteral(text: string): Plain {
  let i = 0;
  const s = text.trim();
  const ws = () => {
    while (i < s.length && /\s/.test(s[i]!)) i++;
  };
  const fail = (msg: string): never => {
    throw new LiteralError(`${msg} at position ${i + 1}`);
  };
  const value = (): Plain => {
    ws();
    const c = s[i];
    if (c === undefined) return fail('Unexpected end');
    if (c === '[' || c === '(') {
      const close = c === '[' ? ']' : ')';
      i++;
      const items: Plain[] = [];
      ws();
      while (s[i] !== close) {
        items.push(value());
        ws();
        if (s[i] === ',') i++;
        else if (s[i] !== close) fail(`Expected , or ${close}`);
        ws();
      }
      i++;
      return items;
    }
    if (c === '{') {
      i++;
      ws();
      if (s[i] === '}') {
        i++;
        return { $dict: [] };
      }
      const first = value();
      ws();
      if (s[i] === ':') {
        const entries: [Plain, Plain][] = [];
        i++;
        entries.push([first, value()]);
        ws();
        while (s[i] === ',') {
          i++;
          ws();
          if (s[i] === '}') break;
          const k = value();
          ws();
          if (s[i] !== ':') fail('Expected :');
          i++;
          entries.push([k, value()]);
          ws();
        }
        if (s[i] !== '}') fail('Expected }');
        i++;
        return { $dict: entries.sort((a, b) => byCanon(a[0], b[0])) };
      }
      const items = [first];
      while (s[i] === ',') {
        i++;
        ws();
        if (s[i] === '}') break;
        items.push(value());
        ws();
      }
      if (s[i] !== '}') fail('Expected }');
      i++;
      return { $set: items.sort(byCanon) };
    }
    if (c === '"' || c === "'") {
      const q = c;
      i++;
      let out = '';
      while (i < s.length && s[i] !== q) {
        if (s[i] === '\\' && i + 1 < s.length) {
          const e = s[i + 1]!;
          out += e === 'n' ? '\n' : e === 't' ? '\t' : e;
          i += 2;
        } else out += s[i++];
      }
      if (s[i] !== q) fail('Unclosed string');
      i++;
      return out;
    }
    const word = /^(True|False|None|null|true|false|-?inf|float\('-?inf'\)|-?\d+(\.\d*)?([eE][-+]?\d+)?)/.exec(s.slice(i));
    if (!word) return fail('Not a Python value');
    i += word[0].length;
    const w = word[0];
    if (w === 'True' || w === 'true') return true;
    if (w === 'False' || w === 'false') return false;
    if (w === 'None' || w === 'null') return null;
    if (/inf/.test(w)) return { $float: w.includes('-') ? '-inf' : 'inf' };
    return Number(w);
  };
  const out = value();
  ws();
  if (i < s.length) fail('Unexpected text');
  return out;
}

// ---- comparison ----

function sortDeep(x: Plain): Plain {
  if (Array.isArray(x)) return x.map(sortDeep).sort(byCanon);
  if (x && typeof x === 'object' && '$dict' in x) return { $dict: x.$dict.map(([k, v]) => [k, sortDeep(v)] as [Plain, Plain]) };
  return x;
}

function numClose(a: Plain, b: Plain): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-5 * Math.max(1, Math.abs(a), Math.abs(b));
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => numClose(x, b[i]!));
  return canon(a) === canon(b);
}

export function plainEqual(a: Plain, b: Plain, opts: { unordered?: boolean } = {}): boolean {
  const x = opts.unordered ? sortDeep(a) : a;
  const y = opts.unordered ? sortDeep(b) : b;
  return canon(x) === canon(y) || numClose(x, y);
}

/** Short text for a Plain value, in the display language's spelling (None/True or null/true). */
export function showPlain(x: Plain): string {
  const js = isJsDisplay();
  if (x === null) return js ? 'null' : 'None';
  if (typeof x === 'boolean') return js ? String(x) : x ? 'True' : 'False';
  if (typeof x === 'string') return JSON.stringify(x);
  if (typeof x === 'number') return String(x);
  if (Array.isArray(x)) return `[${x.map(showPlain).join(', ')}]`;
  if ('$set' in x) return js ? `Set(${x.$set.length}) {${x.$set.map(showPlain).join(', ')}}` : x.$set.length ? `{${x.$set.map(showPlain).join(', ')}}` : 'set()';
  if ('$dict' in x) return `{${x.$dict.map(([k, v]) => `${showPlain(k)}: ${showPlain(v)}`).join(', ')}}`;
  if ('$float' in x) return x.$float;
  if ('$truncated' in x) return `<${x.$truncated} items, truncated>`;
  if ('$cycle' in x) return '↺';
  return `${x.$obj}(${Object.entries(x.fields).map(([k, v]) => `${k}=${showPlain(v)}`).join(', ')})`;
}
