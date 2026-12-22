// Binary tree layout for one step: x = in-order position, y = depth. Pure.
import { isTreeNode, refOf, type Heap } from '../../shared/heap';

export interface TreePos {
  x: number; // column units
  y: number; // depth
}

export interface TreeLayout {
  roots: string[];
  pos: Map<string, TreePos>;
  edges: { from: string; to: string }[];
  width: number; // columns
  depth: number;
}

function child(ref: string, side: 'left' | 'right', heap: Heap): string | null {
  const o = heap[ref];
  if (!isTreeNode(o)) return null;
  const c = refOf(o.fields[side]);
  return c && isTreeNode(heap[c]) ? c : null;
}

export function treeRoots(heap: Heap): string[] {
  const nodes = Object.keys(heap).filter((r) => isTreeNode(heap[r]));
  const isChild = new Set<string>();
  for (const r of nodes) {
    for (const side of ['left', 'right'] as const) {
      const c = child(r, side, heap);
      if (c) isChild.add(c);
    }
  }
  return nodes.filter((r) => !isChild.has(r));
}

export function layoutTrees(heap: Heap, roots = treeRoots(heap)): TreeLayout {
  const pos = new Map<string, TreePos>();
  const edges: { from: string; to: string }[] = [];
  let col = 0;
  let depth = 0;
  const visit = (ref: string, d: number) => {
    if (pos.has(ref)) return; // shared/cyclic node: draw once
    pos.set(ref, { x: -1, y: d }); // reserve before recursing (cycle guard)
    depth = Math.max(depth, d);
    const l = child(ref, 'left', heap);
    const r = child(ref, 'right', heap);
    if (l) {
      edges.push({ from: ref, to: l });
      visit(l, d + 1);
    }
    pos.get(ref)!.x = col++;
    if (r) {
      edges.push({ from: ref, to: r });
      visit(r, d + 1);
    }
  };
  roots.forEach((r, i) => {
    if (i > 0) col += 1; // gap between separate trees
    visit(r, 0);
  });
  return { roots, pos, edges, width: col, depth };
}
