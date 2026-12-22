// Array / string / deque as boxes with index labels and sliding pointer arrows.
import type { IndexPointer } from '../../analysis/pointers';
import type { Heap } from '../../shared/heap';
import type { Value } from '../../shared/trace';
import { preview } from '../format';

export const CELL_W = 38;

interface Props {
  cells: Value[];
  heap: Heap;
  pointers?: IndexPointer[];
  changed?: Set<string>; // indices
  flashKey: number;
  kind?: 'array' | 'string' | 'deque';
}

export function ArrayView({ cells, heap, pointers = [], changed, flashKey, kind = 'array' }: Props) {
  // Pointers at the same index stack downwards.
  const byIndex = new Map<number, number>();
  const placed = [...pointers]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => {
      const level = byIndex.get(p.index) ?? 0;
      byIndex.set(p.index, level + 1);
      return { ...p, level };
    });
  const levels = Math.max(0, ...placed.map((p) => p.level + 1));
  const width = Math.max(cells.length, ...pointers.map((p) => p.index + 1)) * CELL_W;
  return (
    <div className="arr" style={{ width }}>
      {kind === 'deque' && cells.length > 0 && (
        <div className="deque-ends">
          <span>front</span>
          <span>back</span>
        </div>
      )}
      <div className="arr-cells">
        {cells.map((v, i) => {
          const isChanged = changed?.has(String(i));
          const text = kind === 'string' ? String((v as { v: unknown }).v) : preview(v, heap, 2);
          return (
            <div key={i} className="arr-cell" style={{ width: CELL_W }}>
              <div key={isChanged ? flashKey : 'k'} className={`arr-box${isChanged ? ' flash' : ''}`} title={text}>
                {text}
              </div>
              <div className="arr-idx">{i}</div>
            </div>
          );
        })}
        {cells.length === 0 && <div className="muted">(empty)</div>}
      </div>
      {placed.length > 0 && (
        <div className="arr-ptrs" style={{ height: levels * 16 + 4 }}>
          {placed.map((p) => (
            <div
              key={p.name}
              className={`arr-ptr${p.index >= cells.length ? ' past-end' : ''}`}
              style={{ transform: `translate(${p.index * CELL_W}px, ${p.level * 16}px)`, width: CELL_W }}
              title={`${p.name} = ${p.index}`}
            >
              ↑{p.name}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Characters of a Python string as primitive cells. */
export function stringCells(s: string): Value[] {
  return [...s].map((ch) => ({ t: 'str' as const, v: ch }));
}
