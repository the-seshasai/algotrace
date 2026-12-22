// List of lists (grids, or results like [[-1,-1,2],[-1,0,1]]).
import { hasItems, type Heap } from '../../shared/heap';
import { isRef, type Value } from '../../shared/trace';
import { diffHeaps } from '../../analysis/diff';
import { preview } from '../format';
import { CELL_W } from './ArrayView';

interface Props {
  rows: Value[];
  heap: Heap;
  prevHeap?: Heap;
  flashKey: number;
}

export function MatrixView({ rows, heap, prevHeap, flashKey }: Props) {
  const { changedRefs, newRefs } = diffHeaps(prevHeap, heap);
  return (
    <div className="matrix">
      {rows.map((r, ri) => {
        const ref = isRef(r) ? r.ref : '';
        const obj = heap[ref];
        const cells = obj && hasItems(obj) ? obj.items : [];
        const isChanged = prevHeap && (changedRefs.has(ref) || newRefs.has(ref));
        return (
          <div key={ri} className="matrix-row">
            <span className="arr-idx row-idx">{ri}</span>
            <div key={isChanged ? flashKey : 'k'} className={`matrix-cells${isChanged ? ' flash' : ''}`}>
              {cells.map((c, ci) => (
                <div key={ci} className="arr-box" style={{ width: CELL_W }}>
                  {preview(c, heap, 2)}
                </div>
              ))}
              {cells.length === 0 && <span className="muted">[]</span>}
            </div>
          </div>
        );
      })}
      {rows.length === 0 && <div className="muted">(empty)</div>}
    </div>
  );
}
