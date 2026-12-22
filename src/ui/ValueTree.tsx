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
  onMark?: (name: string) => void;
  name: string;
  value: Value;
  heap: Heap;
  path: string[]; // refs on the way down, for cycle detection
  changed?: boolean;
  flashKey?: number;
}

function ValueNode({ name, value, heap, path, changed, flashKey, onMark }: NodeProps) {
  const [open, setOpen] = useState(false);
  const obj = isRef(value) ? heap[value.ref] : undefined;
  const kids = obj ? children(obj) : [];
  const cyclic = isRef(value) && path.includes(value.ref);
  const expandable = kids.length > 0 && !cyclic;
  return (
    <li>
      <span
        key={changed ? flashKey : undefined}
        className={`vt-row${expandable ? ' clickable' : ''}${changed ? ' flash' : ''}`}
        onClick={() => expandable && setOpen(!open)}
      >
        <span className="caret">{expandable ? (open ? '▾' : '▸') : ' '}</span>
        <span className="vname">{name}</span>
        <span className="eq">=</span>
        {obj && <span className="type">{obj.t}</span>}
        <span className="vval">{cyclic ? '↺ (cycle)' : preview(value, heap)}</span>
        {onMark && (
          <button
            className="mark-btn"
            title={`Set the value you expected for ${name} at this step`}
            aria-label={`Set expected value for ${name}`}
            onClick={(e) => {
              e.stopPropagation();
              onMark(name);
            }}
          >
            🎯
          </button>
        )}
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

interface Props {
  vars: Record<string, Value>;
  heap: Heap;
  changed?: Set<string>;
  flashKey?: number;
  onMark?: (name: string) => void;
}

export function ValueTree({ vars, heap, changed, flashKey, onMark }: Props) {
  const entries = Object.entries(vars);
  if (entries.length === 0) return <div className="muted">No variables yet.</div>;
  return (
    <ul className="vt root">
      {entries.map(([k, v]) => (
        <ValueNode key={k} name={k} value={v} heap={heap} path={[]} changed={changed?.has(k)} flashKey={flashKey} onMark={onMark} />
      ))}
    </ul>
  );
}
