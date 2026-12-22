import type { Frame } from '../shared/trace';

interface Props {
  stack: Frame[];
  selected: number;
  onSelect: (i: number) => void;
}

export function CallStack({ stack, selected, onSelect }: Props) {
  return (
    <ol className="callstack" reversed>
      {[...stack].reverse().map((f, ri) => {
        const i = stack.length - 1 - ri;
        return (
          <li key={f.frameId} className={i === selected ? 'selected' : ''} onClick={() => onSelect(i)}>
            {f.func}() <span className="muted">line {f.line}</span>
          </li>
        );
      })}
    </ol>
  );
}
