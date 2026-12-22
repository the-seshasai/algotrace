// Layout for the recursion tree: leaves left to right, parents centred over children. Pure.
import type { RecursionTree } from '../../analysis/recursion';

export interface CallTreeLayout {
  pos: Map<number, { x: number; y: number }>;
  width: number;
  depth: number;
  shown: number;
  hidden: number;
}

export function layoutCallTree(tree: RecursionTree, maxNodes = 500): CallTreeLayout {
  const pos = new Map<number, { x: number; y: number }>();
  let leaf = 0;
  let depth = 0;
  const include = (id: number) => (tree.nodes.get(id)?.order ?? Infinity) < maxNodes;
  const visit = (id: number, d: number): number => {
    const n = tree.nodes.get(id)!;
    depth = Math.max(depth, d);
    const kids = n.children.filter(include);
    let x: number;
    if (kids.length === 0) x = leaf++;
    else {
      const xs = kids.map((k) => visit(k, d + 1));
      x = (xs[0]! + xs.at(-1)!) / 2;
    }
    pos.set(id, { x, y: d });
    return x;
  };
  tree.roots.filter(include).forEach((r) => visit(r, 0));
  return { pos, width: leaf, depth, shown: pos.size, hidden: Math.max(0, tree.nodes.size - pos.size) };
}
