// Design problems: a strip of the ops that ran. The current op is highlighted; clicking one
// jumps to its first recorded step. Chips go ✓/✗ against the expected results.
import { useEffect, useRef } from 'react';
import type { OpView } from '../analysis/ops';

interface Props {
  views: OpView[];
  current: number; // op index at the current step, or -1
  firstWrong: number | null;
  onJump: (step: number) => void;
}

export function OpsTimeline({ views, current, firstWrong, onJump }: Props) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current?.querySelector('.op-chip.current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current]);
  return (
    <div className="ops" ref={strip} role="list" aria-label="Operations">
      {views.map((v) => {
        const cls = [
          'op-chip',
          v.index === current ? 'current' : '',
          v.ok === true ? 'ok' : v.ok === false ? 'bad' : '',
          v.firstStep === null ? 'unrecorded' : '',
        ].join(' ');
        const title =
          (v.error ? `Raised: ${v.error}` : `Returned ${v.output}`) +
          (v.expected !== undefined ? ` · expected ${v.expected}` : '') +
          (v.firstStep === null ? ' · steps not recorded (record budget used up)' : '');
        return (
          <button
            key={v.index}
            role="listitem"
            className={cls}
            title={title}
            disabled={v.firstStep === null}
            onClick={() => v.firstStep !== null && onJump(v.firstStep)}
          >
            <span className="op-n">#{v.index + 1}</span> {v.label}
            {v.ok === true && <span className="ok"> ✓</span>}
            {v.ok === false && <span className="bad"> ✗</span>}
            {v.index === firstWrong && <span className="op-first">first wrong</span>}
          </button>
        );
      })}
    </div>
  );
}
