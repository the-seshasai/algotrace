// Graphs with Cytoscape: one layout per trace (from the union over all steps), then only
// colours change per step: visited, in queue (with order), on stack, current node.
import cytoscape, { type Core } from 'cytoscape';
import { useEffect, useRef } from 'react';
import type { GraphModel, SearchState } from '../../analysis/graphs';

interface Props {
  union: GraphModel;
  present: GraphModel;
  state: SearchState;
}

function cssVar(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

const edgeId = (from: string, to: string) => `e:${from}→${to}`;

export function GraphView({ union, present, state }: Props) {
  const box = useRef<HTMLDivElement | null>(null);
  const cy = useRef<Core | null>(null);

  // Build once per graph (the union is memoised per trace by the caller).
  useEffect(() => {
    if (!box.current) return;
    const fg = cssVar('--fg', '#1f2328');
    const node = cssVar('--node', '#fff');
    const edge = cssVar('--edge', '#57606a');
    const instance = cytoscape({
      container: box.current,
      elements: [
        ...union.nodes.map((id) => ({ data: { id: `n:${id}`, label: id } })),
        ...union.edges.map((e) => ({ data: { id: edgeId(e.from, e.to), source: `n:${e.from}`, target: `n:${e.to}`, label: e.label ?? '' } })),
      ],
      layout:
        union.nodes.length <= 10
          ? { name: 'circle', animate: false }
          : { name: 'cose', animate: false, randomize: false, nodeRepulsion: () => 9000, idealEdgeLength: () => 60 },
      userZoomingEnabled: true,
      boxSelectionEnabled: false,
      autoungrabify: false,
      style: [
        {
          selector: 'node',
          style: {
            label: 'data(label)',
            'text-valign': 'center',
            'text-halign': 'center',
            'font-size': 11,
            'font-family': 'ui-monospace, monospace',
            color: fg,
            'background-color': node,
            'border-width': 1.5,
            'border-color': edge,
            width: 26,
            height: 26,
            'transition-property': 'background-color border-color border-width opacity',
            'transition-duration': 250,
          },
        },
        {
          selector: 'edge',
          style: {
            width: 1.5,
            'line-color': edge,
            'curve-style': 'bezier',
            'target-arrow-shape': union.directed ? 'triangle' : 'none',
            'target-arrow-color': edge,
            label: 'data(label)',
            'font-size': 9,
            color: fg,
            'transition-property': 'opacity line-color',
            'transition-duration': 250,
          },
        },
        { selector: '.absent', style: { opacity: 0.15 } },
        { selector: 'node.visited', style: { 'background-color': '#8fd19e' } },
        { selector: 'node.queued', style: { 'border-color': '#0969da', 'border-width': 3 } },
        { selector: 'node.stacked', style: { 'border-color': '#8250df', 'border-width': 3 } },
        { selector: 'node.current', style: { 'background-color': '#ffd33d', 'border-color': '#bf8700', 'border-width': 3 } },
        { selector: 'node[order]', style: { label: 'data(order)' } },
      ],
    });
    instance.fit(undefined, 12);
    cy.current = instance;
    return () => {
      instance.destroy();
      cy.current = null;
    };
  }, [union]);

  // Per step: which nodes/edges exist yet, and the search state.
  useEffect(() => {
    const c = cy.current;
    if (!c) return;
    const nodes = new Set(present.nodes);
    // Undirected: match edges regardless of orientation (the union uses a canonical one).
    const key = (from: string, to: string) => (union.directed ? edgeId(from, to) : edgeId(...([from, to].sort() as [string, string])));
    const edges = new Set(present.edges.map((e) => key(e.from, e.to)));
    const qOrder = new Map(state.queue.map((id, i) => [id, i + 1]));
    c.batch(() => {
      c.nodes().forEach((n) => {
        const id = n.id().slice(2);
        n.toggleClass('absent', !nodes.has(id));
        n.toggleClass('visited', state.visited.has(id));
        n.toggleClass('queued', qOrder.has(id));
        n.toggleClass('stacked', state.stack.includes(id));
        n.toggleClass('current', state.current.has(id));
        if (qOrder.has(id)) n.data('order', `${id} ·q${qOrder.get(id)}`);
        else n.removeData('order');
      });
      c.edges().forEach((e) => {
        e.toggleClass('absent', !edges.has(key(e.data('source').slice(2), e.data('target').slice(2))));
      });
    });
  }, [present, state, union]);

  return (
    <div className="graph">
      <div ref={box} className="graph-canvas" role="img" aria-label={`Graph ${union.name}`} />
      <div className="graph-legend">
        <span className="lg visited">visited</span>
        <span className="lg queued">in queue (·qN = position)</span>
        <span className="lg stacked">on stack</span>
        <span className="lg current">current</span>
        <span className="muted">{union.directed ? 'directed' : 'undirected'} · {union.nodes.length} nodes</span>
      </div>
    </div>
  );
}
