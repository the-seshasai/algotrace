import { useEffect } from 'react';
import type { Step } from '../shared/trace';

interface Props {
  steps: Step[];
  step: number;
  setStep: (i: number) => void;
}

const EVENT_TEXT: Record<Step['event'], string> = {
  call: 'enter',
  line: 'about to run line',
  return: 'return from',
  exception: 'exception at line',
};

export function StepControls({ steps, step, setStep }: Props) {
  const last = steps.length - 1;
  const cur = steps[step];
  const go = (i: number) => setStep(Math.max(0, Math.min(last, i)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.tagName === 'TEXTAREA') return;
      if (e.key === 'ArrowRight') go(step + 1);
      if (e.key === 'ArrowLeft') go(step - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!cur) return null;
  const what = cur.event === 'line' || cur.event === 'exception' ? `${EVENT_TEXT[cur.event]} ${cur.line}` : `${EVENT_TEXT[cur.event]} ${cur.func}()`;
  return (
    <div className="steps">
      <div className="step-buttons">
        <button onClick={() => go(0)} disabled={step === 0} title="First step">⏮</button>
        <button onClick={() => go(step - 1)} disabled={step === 0} title="Previous (←)">◀ Prev</button>
        <button onClick={() => go(step + 1)} disabled={step === last} title="Next (→)">Next ▶</button>
        <button onClick={() => go(last)} disabled={step === last} title="Last step">⏭</button>
        <span className="step-label">
          Step {step + 1} / {steps.length} · {what}
        </span>
      </div>
      <input
        type="range"
        min={0}
        max={last}
        value={step}
        onChange={(e) => go(Number(e.target.value))}
        aria-label="Step"
      />
    </div>
  );
}
