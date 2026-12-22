// Binary trees: nodes keyed by identity, so moved subtrees (e.g. invert) slide into place.
import { isTreeNode, type Heap } from '../../shared/heap';
import type { TreeLayout } from '../layout/treeLayout';
import { preview } from '../format';
import { clip, pathStyle, straight, translate } from './svg';

const COL_W = 34;
const LEVEL_H = 54;
const R = 13;
const PAD = 8;

interface Props {
  heap: Heap;
  layout: TreeLayout;
  labels: Map<string, string[]>;
  onStack: Set<string>;
  changedRefs: Set<string>;
  newRefs: Set<string>;
  flashKey: number;
}

export function TreeView({ heap, layout, labels, onStack, changedRefs, newRefs, flashKey }: Props) {
  const cx = (r: string) => PAD + layout.pos.get(r)!.x * COL_W + R;
  const cy = (r: string) => PAD + layout.pos.get(r)!.y * LEVEL_H + R;
  const width = PAD * 2 + Math.max(1, layout.width) * COL_W;
  const height = PAD * 2 + (layout.depth + 1) * LEVEL_H;
  const refs = [...layout.pos.keys()];
  return (
    <svg className="viz-svg" width={width} height={height}>
      {layout.edges.map((e) => (
        <path key={e.to} className="edge tree-edge" style={pathStyle(straight(cx(e.from), cy(e.from) + R, cx(e.to), cy(e.to) - R))} />
      ))}
      {refs.map((r) => {
        const o = heap[r];
        const val = isTreeNode(o) && o.fields.val ? preview(o.fields.val, heap, 2) : '?';
        const flash = changedRefs.has(r);
        const cls = labels.has(r) ? ' current' : onStack.has(r) ? ' on-stack' : '';
        return (
          <g key={r} className={`node${cls}${newRefs.has(r) ? ' appear' : ''}`} style={translate(cx(r), cy(r))}>
            <circle key={flash ? flashKey : 'k'} className={flash ? 'svg-flash' : ''} r={R} />
            <text y={4} textAnchor="middle">{clip(val, 4)}</text>
          </g>
        );
      })}
      {refs.flatMap((r) =>
        (labels.get(r) ?? []).map((name, i) => (
          <g key={name} className="ptr-label" style={translate(cx(r), cy(r) + R + 11 + i * 11)}>
            <text textAnchor="middle">{name}</text>
          </g>
        )),
      )}
    </svg>
  );
}
