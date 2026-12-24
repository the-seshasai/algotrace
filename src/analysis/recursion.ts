// Recursion tree from call/return events. Pure.
import type { Heap } from '../shared/heap';
import { isRef, type Step, type Value } from '../shared/trace';

export interface CallNode {
  frameId: number;
  func: string;
  args: { name: string; value: Value; heap: Heap }[];
  key: string; // func + args (refs by identity) — duplicates mean repeated subproblems
  parent: number | null; // frameId
  children: number[];
  depth: number;
  callStep: number;
  returnStep: number | null;
  returnValue?: { value: Value; heap: Heap };
  order: number; // call order, 0-based
}

export interface RecursionTree {
  nodes: Map<number, CallNode>;
  roots: number[];
  keyCounts: Map<string, number>;
}

function argKey(v: Value): string {
  return isRef(v) ? `#${v.ref}` : JSON.stringify(v.v);
}

export function buildRecursionTree(steps: Step[]): RecursionTree {
  const nodes = new Map<number, CallNode>();
  const roots: number[] = [];
  const keyCounts = new Map<string, number>();
  for (const s of steps) {
    const top = s.stack.at(-1);
    if (!top) continue;
    if (s.event === 'call' && !nodes.has(top.frameId)) {
      // At a call event the frame's locals are exactly its arguments.
      const args = Object.entries(top.locals)
        .filter(([n]) => n !== 'self' && n !== 'this')
        .map(([name, value]) => ({ name, value, heap: s.heap }));
      const key = `${top.func}(${args.map((a) => argKey(a.value)).join(',')})`;
      keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
      const parentFrame = s.stack.at(-2);
      const node: CallNode = {
        frameId: top.frameId,
        func: top.func,
        args,
        key,
        parent: parentFrame?.frameId ?? null,
        children: [],
        depth: s.stack.length - 1,
        callStep: s.i,
        returnStep: null,
        order: nodes.size,
      };
      nodes.set(top.frameId, node);
      if (node.parent !== null && nodes.has(node.parent)) nodes.get(node.parent)!.children.push(node.frameId);
      else roots.push(node.frameId);
    } else if (s.event === 'return') {
      const n = nodes.get(top.frameId);
      if (n) {
        n.returnStep = s.i;
        if (s.returnValue) n.returnValue = { value: s.returnValue, heap: s.heap };
      }
    }
  }
  return { nodes, roots, keyCounts };
}

/** Calls whose (func, args) happened more than once, most repeated first. */
export function repeatedCalls(tree: RecursionTree): { key: string; count: number }[] {
  return [...tree.keyCounts.entries()]
    .filter(([, c]) => c > 1)
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count);
}
