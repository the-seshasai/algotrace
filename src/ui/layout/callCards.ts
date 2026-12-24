// Text for the recursion tree's cards: what each call was called with, wrapped into short
// lines so nothing is cut to a few characters. Pure.
import type { CallNode, RecursionTree } from '../../analysis/recursion';
import { preview } from '../format';
import { clip } from '../viz/svg';

export const CARD_CHAR_W = 7.3; // 12px monospace
export const CARD_LINE_H = 16;
const MAX_LINE = 28;
const MAX_ARG_LINES = 4;

export interface CallCard {
  /** Lines inside the card (the function name first, when the tree has several). */
  lines: string[];
  /** Everything, unclipped: the hover text. */
  full: string;
}

/** True when every call in the tree is the same function: cards then show only the arguments. */
export function singleFunction(tree: RecursionTree): string | null {
  let f: string | null = null;
  for (const n of tree.nodes.values()) {
    if (f === null) f = n.func;
    else if (n.func !== f) return null;
  }
  return f;
}

export function callCard(n: CallNode, showFunc: boolean): CallCard {
  const args = n.args.map((a) => `${a.name} = ${preview(a.value, a.heap, 1)}`);
  const full = `${n.func}(${n.args.map((a) => `${a.name}=${preview(a.value, a.heap)}`).join(', ')})`;
  const lines: string[] = [];
  if (showFunc) lines.push(clip(`${n.func}()`, MAX_LINE));
  const oneLine = args.join(', ');
  if (args.length === 0) {
    if (!showFunc) lines.push(`${n.func}()`);
  } else if (oneLine.length <= MAX_LINE - 4) lines.push(oneLine);
  else {
    const room = MAX_ARG_LINES;
    const shown = args.length > room ? args.slice(0, room - 1) : args;
    lines.push(...shown.map((a) => clip(a, MAX_LINE)));
    if (args.length > room) lines.push(`+${args.length - shown.length} more`);
  }
  return { lines, full };
}

export function cardWidth(lines: string[], status: string): number {
  const chars = Math.max(status.length, ...lines.map((l) => l.length));
  return Math.round(Math.min(230, Math.max(64, chars * CARD_CHAR_W + 20)));
}

export function cardHeight(maxLines: number): number {
  return maxLines * CARD_LINE_H + CARD_LINE_H + 10; // + the status line + padding
}
