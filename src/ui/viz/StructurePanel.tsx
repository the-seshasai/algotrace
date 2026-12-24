// Picks a picture for every local in the selected frame.
import type { ReactElement } from 'react';
import { classify, type Kind } from '../../analysis/classify';
import { detectGraph, searchState, type GraphModel } from '../../analysis/graphs';
import { useState } from 'react';
import { GraphView } from './GraphView';
import { changedSlots, diffSteps } from '../../analysis/diff';
import { indexPointers, nodeLabels, type IndexUsage } from '../../analysis/pointers';
import { hasEntries, hasItems, isTreeNode, refOf, type Heap } from '../../shared/heap';
import { isRef, type Step, type Value } from '../../shared/trace';
import { preview } from '../format';
import { nextOf, type Slot } from '../layout/listLayout';
import { layoutTrees, treeRoots } from '../layout/treeLayout';
import { frameLocals } from '../locals';
import { ArrayView, stringCells } from './ArrayView';
import { DictView, SetView } from './DictSetView';
import { LinkedListView } from './LinkedListView';
import { MatrixView } from './MatrixView';
import { TreeView } from './TreeView';

interface Props {
  step: Step;
  prev: Step | undefined;
  frameIdx: number;
  listSlots: Map<string, Slot>;
  /** Union of a graph local over the whole trace (memoised by the caller). */
  graphUnion: (name: string) => GraphModel | null;
  /** Which variables the traced code indexes sequences with (memoised by the caller). */
  indexUse: IndexUsage;
}

/** All ListNodes reachable from the given starting refs, in walk order. */
function reachableList(starts: string[], heap: Heap): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const s of starts) {
    for (let cur: string | null = s; cur && !seen.has(cur); cur = nextOf(cur, heap)) {
      seen.add(cur);
      out.push(cur);
    }
  }
  return out;
}

function subtreeContains(root: string, targets: Set<string>, heap: Heap): boolean {
  const stack = [root];
  const seen = new Set<string>();
  while (stack.length) {
    const r = stack.pop()!;
    if (seen.has(r)) continue;
    seen.add(r);
    if (targets.has(r)) return true;
    const o = heap[r];
    if (!isTreeNode(o)) continue;
    for (const side of ['left', 'right'] as const) {
      const c = refOf(o.fields[side]);
      if (c) stack.push(c);
    }
  }
  return false;
}

export function StructurePanel({ step, prev, frameIdx, listSlots, graphUnion, indexUse }: Props) {
  const [asTable, setAsTable] = useState<Set<string>>(new Set());
  const frame = step.stack[frameIdx];
  if (!frame) return <div className="muted">No frame.</div>;
  const heap = step.heap;
  const locals = frameLocals(frame.locals, heap);
  const diff = diffSteps(prev, step, frame.frameId);
  const flashKey = step.i;
  const pointers = indexPointers(locals, heap, indexUse);
  const labels = nodeLabels(locals, heap);
  const kinds = new Map<string, Kind>(Object.entries(locals).map(([n, v]) => [n, classify(v, heap)]));
  const slotsChanged = (v: Value) => {
    const ref = refOf(v);
    return ref && prev ? changedSlots(prev.heap[ref], heap[ref]!) : new Set<string>();
  };

  const blocks: ReactElement[] = [];
  const scalars: [string, Value][] = [];

  // Linked lists: one diagram for everything reachable from this frame's ListNode locals.
  const listStarts = [...kinds].filter(([, k]) => k === 'linkedlist').map(([n]) => refOf(locals[n])!);
  if (listStarts.length > 0) {
    blocks.push(
      <section key="__lists" className="viz-block">
        <h3>Linked list</h3>
        <div className="viz-scroll">
          <LinkedListView
            heap={heap}
            refs={reachableList(listStarts, heap)}
            slots={listSlots}
            labels={labels}
            changedRefs={diff.changedRefs}
            newRefs={prev ? diff.newRefs : new Set()}
            flashKey={flashKey}
          />
        </div>
      </section>,
    );
  }

  // Trees: draw the trees that contain a node this frame points at.
  const treeTargets = new Set([...kinds].filter(([, k]) => k === 'tree').map(([n]) => refOf(locals[n])!));
  if (treeTargets.size > 0) {
    const roots = treeRoots(heap).filter((r) => subtreeContains(r, treeTargets, heap));
    const onStack = new Set<string>();
    for (const f of step.stack) {
      if (f === frame) continue;
      for (const v of Object.values(f.locals)) {
        const r = refOf(v);
        if (r && isTreeNode(heap[r])) onStack.add(r);
      }
    }
    blocks.push(
      <section key="__trees" className="viz-block">
        <h3>Tree</h3>
        <div className="viz-scroll">
          <TreeView
            heap={heap}
            layout={layoutTrees(heap, roots)}
            labels={labels}
            onStack={onStack}
            changedRefs={diff.changedRefs}
            newRefs={prev ? diff.newRefs : new Set()}
            flashKey={flashKey}
          />
        </div>
      </section>,
    );
  }

  // Graphs first: a graph-like name + shape is drawn with Cytoscape (toggle to table).
  const graphNames = new Set<string>();
  const sstate = searchState(locals, heap);
  for (const [name, v] of Object.entries(locals)) {
    const g = detectGraph(name, v, heap);
    if (!g) continue;
    graphNames.add(name);
    const union = graphUnion(name) ?? g;
    const table = asTable.has(name);
    const toggle = () =>
      setAsTable((s) => {
        const n = new Set(s);
        if (n.has(name)) n.delete(name);
        else n.add(name);
        return n;
      });
    blocks.push(
      <section key={`g:${name}`} className="viz-block">
        <h3>
          {name} <span className="muted">graph ({g.kind})</span>{' '}
          <button className="link" onClick={toggle}>{table ? 'show as graph' : 'show as table'}</button>
        </h3>
        {!table && <GraphView union={union} present={g} state={sstate} />}
      </section>,
    );
  }

  for (const [name, v] of Object.entries(locals)) {
    const kind = kinds.get(name)!;
    if (graphNames.has(name) && !asTable.has(name)) continue;
    const changed = diff.changedLocals.has(name);
    const head = (
      <h3 key={changed ? flashKey : 'k'} className={changed ? 'flash' : ''}>
        {name} <span className="muted">{kind === 'string' ? 'str' : isRef(v) ? heap[v.ref]?.t : ''}</span>
      </h3>
    );
    const obj = isRef(v) ? heap[v.ref] : undefined;
    switch (kind) {
      case 'array':
      case 'deque':
        if (obj && hasItems(obj)) {
          blocks.push(
            <section key={name} className="viz-block">
              {head}
              <div className="viz-scroll">
                <ArrayView cells={obj.items} heap={heap} pointers={pointers.get(name)} changed={slotsChanged(v)} flashKey={flashKey} kind={kind} />
              </div>
            </section>,
          );
        }
        break;
      case 'string':
        if (pointers.has(name)) {
          blocks.push(
            <section key={name} className="viz-block">
              {head}
              <div className="viz-scroll">
                <ArrayView cells={stringCells(String((v as { v: unknown }).v))} heap={heap} pointers={pointers.get(name)} flashKey={flashKey} kind="string" />
              </div>
            </section>,
          );
        } else scalars.push([name, v]);
        break;
      case 'matrix':
        if (obj && hasItems(obj)) {
          blocks.push(
            <section key={name} className="viz-block">
              {head}
              <div className="viz-scroll">
                <MatrixView rows={obj.items} heap={heap} prevHeap={prev?.heap} flashKey={flashKey} />
              </div>
            </section>,
          );
        }
        break;
      case 'dict':
        if (obj && hasEntries(obj)) {
          blocks.push(
            <section key={name} className="viz-block">
              {head}
              <DictView obj={obj} heap={heap} changed={prev ? slotsChanged(v) : undefined} flashKey={flashKey} />
            </section>,
          );
        }
        break;
      case 'set':
        if (obj && hasItems(obj)) {
          const old = prev && isRef(v) ? prev.heap[v.ref] : undefined;
          const prevItems = old && hasItems(old) ? new Set(old.items.map((x) => JSON.stringify(x))) : undefined;
          blocks.push(
            <section key={name} className="viz-block">
              {head}
              <SetView obj={obj} heap={heap} prevItems={prevItems} flashKey={flashKey} />
            </section>,
          );
        }
        break;
      case 'linkedlist':
      case 'tree':
        break; // drawn above
      default:
        scalars.push([name, v]);
    }
  }

  return (
    <div className="structures">
      {scalars.length > 0 && (
        <div className="chips scalars">
          {scalars.map(([name, v]) => {
            const changed = diff.changedLocals.has(name);
            return (
              <span key={changed ? `${name}:${flashKey}` : name} className={`chip${changed ? ' flash' : ''}`}>
                <b>{name}</b> = {preview(v, heap, 1)}
              </span>
            );
          })}
        </div>
      )}
      {blocks}
      {blocks.length === 0 && scalars.length === 0 && <div className="muted">No variables yet.</div>}
    </div>
  );
}
