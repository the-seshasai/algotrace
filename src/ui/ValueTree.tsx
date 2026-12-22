import { useState } from 'react';
import { isRef, type HeapObj, type Value } from '../shared/trace';
import { preview, type Heap } from './format';

function children(o: HeapObj): [string, Value][] {
  if ('items' in o) return o.items.map((v, i) => [String(i), v]);
  if ('entries' in o) return o.entries.map(([k, v]) => [preview(k, {}), v]);
  if ('fields' in o) return Object.entries(o.fields);
  return [];
}

interface NodeProps {
  name: string;
  value: Value;
  heap: Heap;
  path: string[]; // refs on the way down, for cycle detection
  defaultOpen?: boolean;
}

function ValueNode({ name, value, heap, path, defaultOpen = false }: NodeProps) {
  const [open, setOpen] = useState(defaultOpen);
  const obj = isRef(value) ? heap[value.ref] : undefined;
  const kids = obj ? children(obj) : [];
  const cyclic = isRef(value) && path.includes(value.ref);
  const expandable = kids.length > 0 && !cyclic;
  const typeTag = obj ? <span className="type">{obj.t}</span> : null;
  return (
    <li>
      <span
        className={expandable ? 'vt-row clickable' : 'vt-row'}
        onClick={() => expandable && setOpen(!open)}
      >
        <span className="caret">{expandable ? (open ? '▾' : '▸') : ' '}</span>
        <span className="vname">{name}</span>
        <span className="eq">=</span>
        {typeTag}
        <span className="vval">{cyclic ? '↺ (cycle)' : preview(value, heap)}</span>
      </span>
      {open && expandable && (
        <ul className="vt">
          {kids.map(([k, v]) => (
            <ValueNode key={k} name={k} value={v} heap={heap} path={[...path, (value as { ref: string }).ref]} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function ValueTree({ vars, heap }: { vars: Record<string, Value>; heap: Heap }) {
  const entries = Object.entries(vars);
  if (entries.length === 0) return <div className="muted">No variables yet.</div>;
  return (
    <ul className="vt root">
      {entries.map(([k, v]) => (
        <ValueNode key={k} name={k} value={v} heap={heap} path={[]} />
      ))}
    </ul>
  );
}
