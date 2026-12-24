// Layout for the recursion tree, in pixels. Each card has its own width; a subtree takes the
// width of its children side by side (or of its own card, if wider) and the parent is centred
// over its children. Folded nodes hide their subtree. Pure.
import type { RecursionTree } from '../../analysis/recursion';

export interface CallTreeLayout {
  /** Top-left corner of each drawn card. */
  pos: Map<number, { x: number; y: number; w: number }>;
  width: number;
  height: number;
  depth: number;
  shown: number;
  /** Calls not drawn: beyond maxNodes or inside a folded subtree. */
  hidden: number;
  /** Folded node -> number of calls hidden under it. */
  folded: Map<number, number>;
}

export interface CallTreeLayoutOptions {
  cardWidth: (id: number) => number;
  cardHeight: number;
  gapX?: number;
  levelGap?: number;
  collapsed?: ReadonlySet<number>;
  maxNodes?: number;
}

export function layoutCallTree(tree: RecursionTree, o: CallTreeLayoutOptions): CallTreeLayout {
  const gapX = o.gapX ?? 14;
  const levelH = o.cardHeight + (o.levelGap ?? 34);
  const maxNodes = o.maxNodes ?? 500;
  const collapsed = o.collapsed ?? new Set<number>();
  const include = (id: number) => (tree.nodes.get(id)?.order ?? Infinity) < maxNodes;
  const pos = new Map<number, { x: number; y: number; w: number }>();
  const folded = new Map<number, number>();
  let depth = 0;

  const countBelow = (id: number): number =>
    tree.nodes.get(id)!.children.filter(include).reduce((s, k) => s + 1 + countBelow(k), 0);

  const kidsOf = (id: number) => (collapsed.has(id) ? [] : tree.nodes.get(id)!.children.filter(include));

  // Width each subtree needs.
  const need = new Map<number, number>();
  const measure = (id: number): number => {
    const kids = kidsOf(id);
    const own = o.cardWidth(id);
    const kidsW = kids.reduce((s, k) => s + measure(k), 0) + gapX * Math.max(0, kids.length - 1);
    const w = Math.max(own, kidsW);
    need.set(id, w);
    return w;
  };

  // Place the subtree in [left, left + need]; returns the card's centre x.
  const place = (id: number, left: number, d: number): number => {
    depth = Math.max(depth, d);
    const kids = kidsOf(id);
    const w = o.cardWidth(id);
    let cx: number;
    if (kids.length === 0) cx = left + need.get(id)! / 2;
    else {
      const kidsW = kids.reduce((s, k) => s + need.get(k)!, 0) + gapX * (kids.length - 1);
      let x = left + (need.get(id)! - kidsW) / 2;
      const centres = kids.map((k) => {
        const c = place(k, x, d + 1);
        x += need.get(k)! + gapX;
        return c;
      });
      cx = (centres[0]! + centres.at(-1)!) / 2;
    }
    if (collapsed.has(id)) {
      const n = countBelow(id);
      if (n > 0) folded.set(id, n);
    }
    pos.set(id, { x: cx - w / 2, y: d * levelH, w });
    return cx;
  };

  let left = 0;
  for (const r of tree.roots.filter(include)) {
    measure(r);
    place(r, left, 0);
    left += need.get(r)! + gapX;
  }
  return {
    pos,
    width: Math.max(0, left - gapX),
    height: (depth + 1) * levelH - (levelH - o.cardHeight),
    depth,
    shown: pos.size,
    hidden: Math.max(0, tree.nodes.size - pos.size),
    folded,
  };
}

/** Ids whose subtree repeats an earlier call with the same (func, args): the redundant work. */
export function repeatSubtrees(tree: RecursionTree): Set<number> {
  const seen = new Set<string>();
  const out = new Set<number>();
  const byOrder = [...tree.nodes.values()].sort((a, b) => a.order - b.order);
  for (const n of byOrder) {
    if (seen.has(n.key) && n.children.length > 0) out.add(n.frameId);
    seen.add(n.key);
  }
  return out;
}
