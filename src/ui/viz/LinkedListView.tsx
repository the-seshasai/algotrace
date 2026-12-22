// Linked lists: nodes keep a stable slot for the whole trace; arrows animate between targets.
import { isListNode, type Heap } from '../../shared/heap';
import { nextOf, type Slot } from '../layout/listLayout';
import { preview } from '../format';
import { clip, pathStyle, straight, cubic, translate } from './svg';

const W = 40;
const H = 26;
const GAP = 30;
const ROW_H = H + 56;
const LABEL_H = 12;
const PAD = 8;

interface Props {
  heap: Heap;
  refs: string[];
  slots: Map<string, Slot>;
  labels: Map<string, string[]>;
  changedRefs: Set<string>;
  newRefs: Set<string>;
  flashKey: number;
}

export function LinkedListView({ heap, refs, slots, labels, changedRefs, newRefs, flashKey }: Props) {
  const drawn = refs.filter((r) => slots.has(r) && isListNode(heap[r]));
  const drawnSet = new Set(drawn);
  const rows = [...new Set(drawn.map((r) => slots.get(r)!.row))].sort((a, b) => a - b);
  const rowIdx = new Map(rows.map((r, i) => [r, i]));
  const maxLabels = Math.max(1, ...drawn.map((r) => labels.get(r)?.length ?? 0));
  const top = PAD + maxLabels * LABEL_H + 4;
  const X = (r: string) => PAD + slots.get(r)!.col * (W + GAP);
  const Y = (r: string) => top + rowIdx.get(slots.get(r)!.row)! * ROW_H;
  const maxCol = Math.max(0, ...drawn.map((r) => slots.get(r)!.col));
  const width = PAD * 2 + (maxCol + 1) * (W + GAP);
  const height = top + rows.length * ROW_H - 16;

  const edges = drawn.flatMap((from) => {
    const to = nextOf(from, heap);
    if (!to || !drawnSet.has(to)) return [];
    const s = slots.get(from)!;
    const t = slots.get(to)!;
    const sx = X(from), sy = Y(from), tx = X(to), ty = Y(to);
    let d: string;
    if (s.row === t.row && t.col === s.col + 1) d = straight(sx + W, sy + H / 2, tx - 2, ty + H / 2);
    else if (s.row === t.row && t.col === s.col - 1) d = straight(sx, sy + H / 2, tx + W + 2, ty + H / 2);
    else if (s.row === t.row) {
      const dip = 22 + Math.min(20, Math.abs(t.col - s.col) * 4);
      d = cubic(sx + W / 2, sy + H, sx + W / 2, sy + H + dip, tx + W / 2 + 6, ty + H + dip, tx + W / 2 + 6, ty + H + 3);
    } else {
      const down = ty > sy;
      const y1 = down ? sy + H : sy;
      const y2 = down ? ty - 3 : ty + H + 3;
      d = cubic(sx + W / 2, y1, sx + W / 2, (y1 + y2) / 2, tx + W / 2, (y1 + y2) / 2, tx + W / 2, y2);
    }
    return [{ from, d, back: !(s.row === t.row && Math.abs(t.col - s.col) === 1) }];
  });

  return (
    <svg className="viz-svg" width={width} height={height}>
      <defs>
        <marker id="ll-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" className="arrowhead" />
        </marker>
      </defs>
      {edges.map((e) => (
        <path key={e.from} className={`edge${e.back ? ' back' : ''}`} style={pathStyle(e.d)} markerEnd="url(#ll-arrow)" />
      ))}
      {drawn.map((r) => {
        const o = heap[r];
        const val = isListNode(o) && o.fields.val ? preview(o.fields.val, heap, 2) : '?';
        const flash = changedRefs.has(r);
        return (
          <g key={r} className={`node${newRefs.has(r) ? ' appear' : ''}${labels.has(r) ? ' pointed' : ''}`} style={translate(X(r), Y(r))}>
            <rect key={flash ? flashKey : 'k'} className={flash ? 'svg-flash' : ''} width={W} height={H} rx={5} />
            <text x={W / 2} y={H / 2 + 4} textAnchor="middle">{clip(val, 5)}</text>
          </g>
        );
      })}
      {drawn.flatMap((r) =>
        (labels.get(r) ?? []).map((name, i) => (
          <g key={name} className="ptr-label" style={translate(X(r) + W / 2, Y(r) - 6 - i * LABEL_H)}>
            <text textAnchor="middle">{name}</text>
          </g>
        )),
      )}
    </svg>
  );
}
