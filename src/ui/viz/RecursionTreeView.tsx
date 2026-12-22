// Recursion tree that grows as you step. Repeated (func, args) calls are marked in red.
import { useEffect, useMemo, useRef } from 'react';
import { repeatedCalls, type CallNode, type RecursionTree } from '../../analysis/recursion';
import type { Step } from '../../shared/trace';
import type { CallTreeLayout } from '../layout/callTreeLayout';
import { preview } from '../format';
import { clip, pathStyle, straight, translate } from './svg';

const BOX_W = 76;
const BOX_H = 20;
const COL_W = 82;
const LEVEL_H = 48;
const PAD = 8;

export function callLabel(n: CallNode): string {
  return `${n.func}(${n.args.map((a) => preview(a.value, a.heap, 2)).join(', ')})`;
}

interface Props {
  tree: RecursionTree;
  layout: CallTreeLayout;
  step: Step;
  onJump: (stepIndex: number) => void;
}

export function RecursionTreeView({ tree, layout, step, onJump }: Props) {
  const activeId = step.stack.at(-1)?.frameId;
  const stackIds = new Set(step.stack.map((f) => f.frameId));
  const activeRef = useRef<SVGGElement | null>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [activeId]);

  const repeats = useMemo(() => {
    const labelOf = new Map<string, string>();
    for (const n of tree.nodes.values()) if (!labelOf.has(n.key)) labelOf.set(n.key, callLabel(n));
    return repeatedCalls(tree).map((r) => ({ ...r, label: labelOf.get(r.key) ?? r.key }));
  }, [tree]);

  const X = (id: number) => PAD + layout.pos.get(id)!.x * COL_W;
  const Y = (id: number) => PAD + layout.pos.get(id)!.y * LEVEL_H;
  const visible = [...layout.pos.keys()].filter((id) => tree.nodes.get(id)!.callStep <= step.i);
  const width = PAD * 2 + Math.max(1, layout.width) * COL_W;
  const height = PAD * 2 + (layout.depth + 1) * LEVEL_H;

  return (
    <div className="rec">
      {repeats.length > 0 ? (
        <div className="banner warn">
          Repeated calls (same arguments): {repeats.slice(0, 3).map((r) => `${r.label} ×${r.count}`).join(' · ')}
          {repeats.length > 3 && ` · +${repeats.length - 3} more`}. Memoizing would skip the repeats.
        </div>
      ) : (
        <div className="muted">No call was repeated with the same arguments.</div>
      )}
      <div className="rec-scroll">
        <svg className="viz-svg" width={width} height={height}>
          {visible.map((id) => {
            const n = tree.nodes.get(id)!;
            if (n.parent === null || !layout.pos.has(n.parent)) return null;
            const d = straight(X(n.parent) + BOX_W / 2, Y(n.parent) + BOX_H, X(id) + BOX_W / 2, Y(id));
            return <path key={id} className="edge tree-edge" style={pathStyle(d)} />;
          })}
          {visible.map((id) => {
            const n = tree.nodes.get(id)!;
            const done = n.returnStep !== null && n.returnStep <= step.i;
            const dup = (tree.keyCounts.get(n.key) ?? 0) > 1;
            const cls = id === activeId ? ' active' : stackIds.has(id) ? ' on-stack' : done ? ' done' : '';
            const label = callLabel(n);
            return (
              <g
                key={id}
                ref={id === activeId ? activeRef : undefined}
                className={`call appear${cls}${dup ? ' dup' : ''}`}
                style={translate(X(id), Y(id))}
                onClick={() => onJump(n.callStep)}
              >
                <title>{`${label}${n.returnValue ? ` → ${preview(n.returnValue.value, n.returnValue.heap)}` : ''} (click to jump)`}</title>
                <rect width={BOX_W} height={BOX_H} rx={4} />
                <text x={BOX_W / 2} y={14} textAnchor="middle">{clip(label, 13)}</text>
                {done && n.returnValue && (
                  <text className="ret" x={BOX_W / 2} y={BOX_H + 12} textAnchor="middle">
                    → {clip(preview(n.returnValue.value, n.returnValue.heap, 2), 10)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      {layout.hidden > 0 && <div className="muted">+{layout.hidden} more calls not drawn.</div>}
    </div>
  );
}
