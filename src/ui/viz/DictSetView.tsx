// Dicts as key/value tables, sets as chips. New/changed entries flash.
import type { DictObj, Heap, ItemsObj } from '../../shared/heap';
import { preview } from '../format';

export function DictView({ obj, heap, changed, flashKey }: { obj: DictObj; heap: Heap; changed?: Set<string>; flashKey: number }) {
  if (obj.entries.length === 0) return <div className="muted">{'{}'} (empty)</div>;
  return (
    <table className="dict">
      <tbody>
        {obj.entries.map(([k, v]) => {
          const key = JSON.stringify(k);
          const isChanged = changed?.has(key);
          return (
            <tr key={isChanged ? `${key}:${flashKey}` : key} className={isChanged ? 'flash' : ''}>
              <td className="dict-k">{preview(k, heap, 2)}</td>
              <td className="dict-v">{preview(v, heap, 1)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function SetView({ obj, heap, prevItems, flashKey }: { obj: ItemsObj; heap: Heap; prevItems?: Set<string>; flashKey: number }) {
  if (obj.items.length === 0) return <div className="muted">set() (empty)</div>;
  return (
    <div className="chips">
      {obj.items.map((v) => {
        const key = JSON.stringify(v);
        const isNew = prevItems && !prevItems.has(key);
        return (
          <span key={isNew ? `${key}:${flashKey}` : key} className={`chip${isNew ? ' flash' : ''}`}>
            {preview(v, heap, 2)}
          </span>
        );
      })}
    </div>
  );
}
