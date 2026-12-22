import type { RecursionTree } from '../analysis/recursion';
import type { Frame } from '../shared/trace';
import { preview } from './format';

interface Props {
  stack: Frame[];
  selected: number;
  onSelect: (i: number) => void;
  tree: RecursionTree;
}

export function CallStack({ stack, selected, onSelect, tree }: Props) {
  return (
    <ol className="callstack" reversed>
      {[...stack].reverse().map((f, ri) => {
        const i = stack.length - 1 - ri;
        const call = tree.nodes.get(f.frameId);
        const args = call ? call.args.map((a) => preview(a.value, a.heap)).join(', ') : '';
        return (
          <li key={f.frameId} className={i === selected ? 'selected' : ''} onClick={() => onSelect(i)}>
            {f.func}({args}) <span className="muted">line {f.line}</span>
          </li>
        );
      })}
    </ol>
  );
}
