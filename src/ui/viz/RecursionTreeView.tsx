// Recursion tree that grows as you step. Cards show each call's arguments and, once it
// returned, its value. Zoom (buttons, Ctrl+wheel), pan (drag, wheel), fit, follow the running
// call, fold subtrees. Repeated (func, args) calls get a red dashed border and a ×count.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { repeatedCalls, type CallNode, type RecursionTree } from '../../analysis/recursion';
import type { Step } from '../../shared/trace';
import { layoutCallTree, repeatSubtrees } from '../layout/callTreeLayout';
import { CARD_LINE_H, callCard, cardHeight, cardWidth, singleFunction } from '../layout/callCards';
import { preview } from '../format';
import { clip, cubic } from './svg';

const PAD = 16;
const LEVEL_GAP = 34;
const MIN_K = 0.15;
const MAX_K = 2.5;

export function callLabel(n: CallNode): string {
  return `${n.func}(${n.args.map((a) => preview(a.value, a.heap, 2)).join(', ')})`;
}

interface Props {
  tree: RecursionTree;
  step: Step;
  onJump: (stepIndex: number) => void;
}

interface View {
  k: number;
  x: number;
  y: number;
}

const retText = (n: CallNode) => (n.returnValue ? `→ ${clip(preview(n.returnValue.value, n.returnValue.heap, 1), 18)}` : '');
const activateOnKey = (fn: () => void) => (e: ReactKeyboardEvent) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    e.stopPropagation();
    fn();
  }
};

export function RecursionTreeView({ tree, step, onJump }: Props) {
  const func = useMemo(() => singleFunction(tree), [tree]);
  const repeatSet = useMemo(() => repeatSubtrees(tree), [tree]);
  const [foldRepeats, setFoldRepeats] = useState(false);
  const [manual, setManual] = useState<Map<number, boolean>>(new Map());
  const [follow, setFollow] = useState(true);
  useEffect(() => setManual(new Map()), [tree]);

  const cards = useMemo(() => {
    const m = new Map<number, { lines: string[]; full: string; w: number; dup: number }>();
    for (const n of tree.nodes.values()) {
      const c = callCard(n, func === null);
      const dup = tree.keyCounts.get(n.key) ?? 0;
      const status = retText(n) || 'waiting';
      m.set(n.frameId, { ...c, dup: dup > 1 ? dup : 0, w: cardWidth(c.lines, status) + (dup > 1 ? 22 : 0) });
    }
    return m;
  }, [tree, func]);
  const maxLines = useMemo(() => Math.max(1, ...[...cards.values()].map((c) => c.lines.length)), [cards]);
  const H = cardHeight(maxLines);

  const collapsed = useMemo(() => {
    const s = new Set<number>();
    for (const n of tree.nodes.values()) {
      const id = n.frameId;
      if (n.children.length > 0 && (manual.get(id) ?? (foldRepeats && repeatSet.has(id)))) s.add(id);
    }
    return s;
  }, [tree, manual, foldRepeats, repeatSet]);
  const layout = useMemo(
    () => layoutCallTree(tree, { cardWidth: (id) => cards.get(id)!.w, cardHeight: H, levelGap: LEVEL_GAP, collapsed }),
    [tree, cards, H, collapsed],
  );
  const toggleFold = (id: number) => setManual((m) => new Map(m).set(id, !collapsed.has(id)));

  const repeats = useMemo(() => {
    const labelOf = new Map<string, string>();
    for (const n of tree.nodes.values()) if (!labelOf.has(n.key)) labelOf.set(n.key, callLabel(n));
    return repeatedCalls(tree).map((r) => ({ ...r, label: labelOf.get(r.key) ?? r.key }));
  }, [tree]);

  // The running call, or the folded card it is hidden under.
  const stackIds = new Set(step.stack.map((f) => f.frameId));
  const rawActive = step.stack.at(-1)?.frameId;
  let activeId = rawActive;
  while (activeId !== undefined && !layout.pos.has(activeId)) {
    const p = tree.nodes.get(activeId)?.parent;
    activeId = p === null || p === undefined ? undefined : p;
  }

  // ---- viewport: zoom and pan ----
  const box = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>({ k: 1, x: PAD, y: PAD });
  const [dragging, setDragging] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const fit = useCallback(() => {
    if (!size.w || !size.h) return;
    const k = Math.max(MIN_K, Math.min(1.25, (size.w - 2 * PAD) / Math.max(1, layout.width), (size.h - 2 * PAD) / Math.max(1, layout.height)));
    setView({ k, x: (size.w - layout.width * k) / 2, y: PAD });
    setFollow(false);
  }, [size, layout]);

  const zoomAt = useCallback((factor: number, cx: number, cy: number) => {
    setView((v) => {
      const k = Math.max(MIN_K, Math.min(MAX_K, v.k * factor));
      const f = k / v.k;
      return { k, x: cx - (cx - v.x) * f, y: cy - (cy - v.y) * f };
    });
  }, []);

  // A new tree starts fitted when that still leaves the text readable, else at 100% on the root.
  const shownFor = useRef<RecursionTree | null>(null);
  useEffect(() => {
    if (!size.w || !size.h || shownFor.current === tree) return;
    shownFor.current = tree;
    const k = Math.min(1.25, (size.w - 2 * PAD) / Math.max(1, layout.width), (size.h - 2 * PAD) / Math.max(1, layout.height));
    if (k >= 0.75) setView({ k, x: (size.w - layout.width * k) / 2, y: PAD });
    else {
      const root = layout.pos.get(tree.roots[0] ?? -1);
      setView({ k: 1, x: root ? size.w / 2 - (root.x + root.w / 2) : PAD, y: PAD });
    }
  }, [tree, size, layout]);

  // Keep the running call in view while following.
  const activePos = activeId !== undefined ? layout.pos.get(activeId) : undefined;
  useEffect(() => {
    if (!follow || !activePos || !size.w) return;
    // Camera follows: the running call centred across, a little above the middle (never
    // scrolling the root below the top edge).
    setView((v) => ({
      k: v.k,
      x: size.w / 2 - (activePos.x + activePos.w / 2) * v.k,
      y: Math.min(PAD, size.h * 0.45 - (activePos.y + H / 2) * v.k),
    }));
  }, [follow, activePos?.x, activePos?.y, activePos?.w, size.w, size.h, H]);

  // Wheel: Ctrl/Cmd zooms around the cursor, otherwise pans. Needs a non-passive listener.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.0025), e.clientX - r.left, e.clientY - r.top);
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
      setFollow(false);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const drag = useRef<{ px: number; py: number; vx: number; vy: number; moved: boolean } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    drag.current = { px: e.clientX, py: e.clientY, vx: view.x, vy: view.y, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.px, dy = e.clientY - d.py;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    if (!d.moved) {
      d.moved = true;
      setDragging(true);
      setFollow(false);
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    setView((v) => ({ ...v, x: d.vx + dx, y: d.vy + dy }));
  };
  const endDrag = () => {
    setDragging(false);
    // Let the click that ends a drag see `moved`, then forget it.
    setTimeout(() => (drag.current = null), 0);
  };
  const clicked = (fn: () => void) => () => {
    if (drag.current?.moved) return;
    fn();
  };

  const visible = [...layout.pos.keys()].filter((id) => tree.nodes.get(id)!.callStep <= step.i);
  const center = (id: number) => {
    const p = layout.pos.get(id)!;
    return { x: p.x + p.w / 2, top: p.y, bottom: p.y + H };
  };
  const levelH = H + LEVEL_GAP;

  return (
    <div className="rec">
      <div className="rec-bar">
        <span className="rec-title">
          {func ? <code>{func}(…)</code> : 'Calls'} <span className="muted">{tree.nodes.size} calls</span>
        </span>
        {repeats.length > 0 ? (
          <span
            className="rec-repeats"
            title={`${repeats.map((r) => `${r.label} ×${r.count}`).join('\n')}\n\nMemoizing would skip the repeats.`}
          >
            {repeats.length} repeated: {repeats.slice(0, 2).map((r) => `${r.label} ×${r.count}`).join(' · ')}
            {repeats.length > 2 && ' …'}
          </span>
        ) : (
          <span className="muted">no repeated calls</span>
        )}
        <span className="rec-tools">
          {repeatSet.size > 0 && (
            <button className={foldRepeats ? 'on' : ''} aria-pressed={foldRepeats} onClick={() => { setFoldRepeats(!foldRepeats); setManual(new Map()); }} title="Fold every subtree that repeats an earlier call">
              Fold repeats
            </button>
          )}
          <button onClick={() => zoomAt(1 / 1.25, size.w / 2, size.h / 2)} aria-label="Zoom out" title="Zoom out (Ctrl+wheel)">−</button>
          <span className="muted small zoom">{Math.round(view.k * 100)}%</span>
          <button onClick={() => zoomAt(1.25, size.w / 2, size.h / 2)} aria-label="Zoom in" title="Zoom in (Ctrl+wheel)">+</button>
          <button onClick={fit} title="Show the whole tree">Fit</button>
          <button className={follow ? 'on' : ''} aria-pressed={follow} onClick={() => setFollow(!follow)} title="Keep the running call in view">
            Follow
          </button>
        </span>
      </div>

      <div
        ref={box}
        className={`rec-view${dragging ? ' dragging' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div className="rec-depths" aria-hidden="true">
          {Array.from({ length: layout.depth + 1 }, (_, d) => {
            const y = (d * levelH + H / 2) * view.k + view.y;
            return y > -10 && y < size.h + 10 ? (
              <span key={d} style={{ top: y }}>{d === 0 ? 'depth 0' : d}</span>
            ) : null;
          })}
        </div>
        <svg className="viz-svg rec-svg" width="100%" height="100%">
          <g className={dragging ? '' : 'rec-pan'} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
            {visible.map((id) => {
              const n = tree.nodes.get(id)!;
              if (n.parent === null || !layout.pos.has(n.parent)) return null;
              const a = center(n.parent), b = center(id);
              const ym = (a.bottom + b.top) / 2;
              const onPath = stackIds.has(id) && stackIds.has(n.parent);
              return <path key={id} className={`rec-edge${onPath ? ' on-path' : ''}`} d={cubic(a.x, a.bottom, a.x, ym, b.x, ym, b.x, b.top)} />;
            })}
            {visible.map((id) => {
              const n = tree.nodes.get(id)!;
              const c = cards.get(id)!;
              const p = layout.pos.get(id)!;
              const done = n.returnStep !== null && n.returnStep <= step.i;
              const isActive = id === activeId;
              const state = isActive ? 'active' : stackIds.has(id) ? 'on-stack' : done ? 'done' : 'gone';
              const status = isActive
                ? 'running'
                : state === 'on-stack' ? 'waiting' : done ? retText(n) || 'returned' : 'raised';
              const folded = layout.folded.get(id);
              const canFold = n.children.length > 0 && !folded;
              return (
                <g key={id} className={`call ${state}${c.dup ? ' dup' : ''}`} transform={`translate(${p.x}, ${p.y})`}>
                  <g
                    role="button"
                    tabIndex={0}
                    aria-label={`${c.full}, ${status}. Jump to this call`}
                    onClick={clicked(() => onJump(n.callStep))}
                    onKeyDown={activateOnKey(() => onJump(n.callStep))}
                  >
                    <title>{`${c.full}${n.returnValue ? ` → ${preview(n.returnValue.value, n.returnValue.heap)}` : ''}${c.dup ? `\ncalled ${c.dup}× with these arguments` : ''}\n(click to jump to this call)`}</title>
                    <rect width={p.w} height={H} rx={6} />
                    {c.lines.map((l, i) => (
                      <text key={i} x={p.w / 2} y={10 + CARD_LINE_H * (i + 0.75)} textAnchor="middle" className={func === null && i === 0 ? 'fn' : 'args'}>
                        {l}
                      </text>
                    ))}
                    <text x={p.w / 2} y={10 + CARD_LINE_H * (maxLines + 0.7)} textAnchor="middle" className="status">{status}</text>
                    {c.dup > 0 && (
                      <text x={p.w - 5} y={12} textAnchor="end" className="dup-n">×{c.dup}</text>
                    )}
                  </g>
                  {folded !== undefined && (
                    <g
                      className="fold-pill"
                      role="button"
                      tabIndex={0}
                      aria-label={`Unfold ${folded} calls`}
                      transform={`translate(${p.w / 2}, ${H + 4})`}
                      onClick={clicked(() => toggleFold(id))}
                      onKeyDown={activateOnKey(() => toggleFold(id))}
                    >
                      <rect x={-34} width={68} height={17} rx={8.5} />
                      <text y={12.5} textAnchor="middle">▸ {folded} calls</text>
                    </g>
                  )}
                  {canFold && (
                    <g
                      className="fold-btn"
                      role="button"
                      tabIndex={0}
                      aria-label="Fold this subtree"
                      transform={`translate(${p.w / 2}, ${H})`}
                      onClick={clicked(() => toggleFold(id))}
                      onKeyDown={activateOnKey(() => toggleFold(id))}
                    >
                      <title>Fold this subtree</title>
                      <circle r={7} />
                      <text y={4} textAnchor="middle">−</text>
                    </g>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      </div>

      <div className="rec-legend">
        <span className="lg-card active">running</span>
        <span className="lg-card on-stack">waiting on a call</span>
        <span className="lg-card done">returned</span>
        <span className="lg-card dup">repeated</span>
        <span className="muted">drag to pan · Ctrl+wheel to zoom · click a call to jump</span>
        {layout.hidden > [...layout.folded.values()].reduce((a, b) => a + b, 0) && <span className="muted">· first 500 calls drawn</span>}
      </div>
    </div>
  );
}
