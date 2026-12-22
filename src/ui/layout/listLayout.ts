// Stable positions for every ListNode across a whole trace. Pure.
// A node keeps its slot for the entire trace, so pointer changes show up as arrows
// moving (e.g. reversing a list flips arrows in place instead of shuffling nodes).
import { isListNode, refOf, type Heap } from '../../shared/heap';
import type { Step } from '../../shared/trace';

export interface Slot {
  row: number;
  col: number;
}

function listNodes(heap: Heap): string[] {
  return Object.keys(heap).filter((r) => isListNode(heap[r]));
}

export function nextOf(ref: string, heap: Heap): string | null {
  const o = heap[ref];
  if (!isListNode(o)) return null;
  const n = refOf(o.fields.next);
  return n && isListNode(heap[n]) ? n : null;
}

export function layoutLinkedLists(steps: Pick<Step, 'heap'>[]): Map<string, Slot> {
  const pos = new Map<string, Slot>();
  const rowLen: number[] = [];
  let createdRow: number | null = null;
  let initial = true;

  const place = (ref: string, row: number) => {
    pos.set(ref, { row, col: rowLen[row]! });
    rowLen[row]! += 1;
  };
  const newRow = () => {
    rowLen.push(0);
    return rowLen.length - 1;
  };

  for (const step of steps) {
    const heap = step.heap;
    let unplaced = listNodes(heap).filter((r) => !pos.has(r));
    if (unplaced.length === 0) continue;

    while (unplaced.length > 0) {
      const set = new Set(unplaced);
      const hasUnplacedPred = new Set<string>();
      for (const r of unplaced) {
        const n = nextOf(r, heap);
        if (n && set.has(n)) hasUnplacedPred.add(n);
      }
      const start = unplaced.find((r) => !hasUnplacedPred.has(r)) ?? unplaced[0]!; // pure cycle: any node

      let row: number;
      if (initial) {
        row = newRow();
      } else {
        const pred = listNodes(heap).find((r) => pos.has(r) && nextOf(r, heap) === start);
        const ps = pred ? pos.get(pred) : undefined;
        if (ps && ps.col === rowLen[ps.row]! - 1) row = ps.row;
        else row = createdRow ??= newRow();
      }
      for (let cur: string | null = start; cur && !pos.has(cur); cur = nextOf(cur, heap)) place(cur, row);
      unplaced = unplaced.filter((r) => !pos.has(r));
    }
    initial = false;
  }
  return pos;
}

/** Does the chain starting at `ref` loop back on itself? Returns the ref where it re-enters. */
export function cycleEntry(ref: string, heap: Heap): string | null {
  const seen = new Set<string>();
  for (let cur: string | null = ref; cur; cur = nextOf(cur, heap)) {
    if (seen.has(cur)) return cur;
    seen.add(cur);
  }
  return null;
}
