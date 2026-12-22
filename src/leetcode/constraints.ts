// Parses a problem's "Constraints" list into size limits and value ranges. Pure.
// Shapes seen on real problems (tests/fixtures/constraints.json):
//   "2 <= nums.length <= 10^4"            size of nums
//   "-10^9 <= nums[i] <= 10^9"            element range of nums
//   "1 <= k <= nums.length <= 10^5"       chain; k is bounded by nums' length
//   "m == grid.length", "1 <= m, n <= 300" aliases for a grid's sides
//   "The number of nodes in the tree is in the range [0, 10^4]."
//   "0 <= n <= 30"                        plain integer parameter
import type { MetaParam } from '../shared/metadata';

export interface Constraints {
  /** param name -> max size (length, node count, or grid side) */
  sizes: Record<string, number>;
  /** param name -> min size (e.g. 2 for "2 <= nums.length") */
  minSizes: Record<string, number>;
  /** param name -> [min, max] of the value (scalars) or of its elements (arrays, nodes) */
  values: Record<string, [number, number]>;
  /** integer param -> collection param whose length bounds it (e.g. k <= nums.length) */
  boundedBy: Record<string, string>;
  /** the constraint lines as text */
  items: string[];
}

const ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ', '&le;': '<=', '&ge;': '>=' };

/** The <li> texts of the Constraints section, with <sup>x</sup> written as ^x. */
export function constraintItems(contentHtml: string | null | undefined): string[] {
  if (!contentHtml) return [];
  const at = contentHtml.search(/Constraints/i);
  if (at < 0) return [];
  const ul = /<ul[^>]*>([\s\S]*?)<\/ul>/i.exec(contentHtml.slice(at));
  if (!ul?.[1]) return [];
  return [...ul[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((m) =>
    m[1]!
      .replace(/<sup>\s*([^<]*?)\s*<\/sup>/gi, '^$1')
      .replace(/<[^>]+>/g, '')
      .replace(/&[a-z#0-9]+;/gi, (e) => ENTITIES[e] ?? e)
      .replace(/≤/g, '<=')
      .replace(/≥/g, '>=')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

/** Evaluates "10^4", "2 * 10^4", "-10^9", "2^31 - 1", "5000". Returns null if it isn't a number. */
export function evalNumber(text: string): number | null {
  const s = text.replace(/\s+/g, '');
  if (!/^-?[\d^*+\-.]+$/.test(s)) return null;
  const terms = s.match(/[+-]?[^+-]+/g);
  if (!terms) return null;
  let total = 0;
  for (const term of terms) {
    const sign = term.startsWith('-') ? -1 : 1;
    let prod = 1;
    for (const factor of term.replace(/^[+-]/, '').split('*')) {
      const [b, e] = factor.split('^');
      const base = Number(b);
      const exp = e === undefined ? 1 : Number(e);
      if (!Number.isFinite(base) || !Number.isFinite(exp)) return null;
      prod *= base ** exp;
    }
    total += sign * prod;
  }
  return total;
}

export function parseConstraints(items: string[], params: MetaParam[]): Constraints {
  const out: Constraints = { sizes: {}, minSizes: {}, values: {}, boundedBy: {}, items };
  const names = new Set(params.map((p) => p.name));
  const nodeParams = params.filter((p) => /^(ListNode|TreeNode|Node)(\[\])?$/.test(p.type)).map((p) => p.name);
  const alias = new Map<string, string>(); // m -> grid

  for (const raw of items) {
    const eq = /^(\w+)\s*==\s*(\w+)(\[\w+\])?\.length$/.exec(raw);
    if (eq && names.has(eq[2]!)) {
      alias.set(eq[1]!, eq[2]!);
      continue;
    }
    const range = /number of nodes[^[]*\[\s*([^,\]]+)\s*,\s*([^\]]+)\]/i.exec(raw);
    if (range) {
      const lo = evalNumber(range[1]!);
      const hi = evalNumber(range[2]!);
      for (const p of nodeParams) {
        if (hi !== null) out.sizes[p] = hi;
        if (lo !== null) out.minSizes[p] = lo;
      }
      continue;
    }
    // Chains: a <= x <= y <= b (also with <).
    const parts = raw.replace(/\.$/, '').split(/\s*<=?\s*/);
    if (parts.length < 2) continue;
    const nums = parts.map(evalNumber);
    parts.forEach((expr, i) => {
      if (nums[i] !== null) return;
      const lo = nums.slice(0, i).reverse().find((n) => n !== null) ?? null;
      const hi = nums.slice(i + 1).find((n) => n !== null) ?? null;
      for (const one of expr.split(/\s*,\s*/)) {
        const len = /^(\w+)(\[\w+\])?\.length$/.exec(one);
        const elem = /^(\w+)\[\w+\](\[\w+\])?$/.exec(one);
        if (len && names.has(len[1]!)) {
          if (hi !== null) out.sizes[len[1]!] = hi;
          if (lo !== null && !len[2]) out.minSizes[len[1]!] = lo;
        } else if (elem && names.has(elem[1]!)) {
          if (lo !== null && hi !== null) out.values[elem[1]!] = [lo, hi];
        } else if (/^Node\.val$/.test(one)) {
          if (lo !== null && hi !== null) for (const p of nodeParams) out.values[p] = [lo, hi];
        } else if (alias.has(one)) {
          if (hi !== null) out.sizes[alias.get(one)!] = Math.max(out.sizes[alias.get(one)!] ?? 0, hi);
          if (lo !== null) out.minSizes[alias.get(one)!] = Math.max(out.minSizes[alias.get(one)!] ?? 0, lo);
        } else if (names.has(one)) {
          if (lo !== null && hi !== null) out.values[one] = [lo, hi];
          // "k <= nums.length": bounded by a collection's length
          const next = parts[i + 1] && /^(\w+)\.length$/.exec(parts[i + 1]!);
          if (next && names.has(next[1]!)) {
            out.boundedBy[one] = next[1]!;
            if (lo !== null) out.values[one] = [lo, out.values[one]?.[1] ?? Number.MAX_SAFE_INTEGER];
          }
        }
      }
    });
  }
  return out;
}
