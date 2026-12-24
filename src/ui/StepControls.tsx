import { useEffect } from 'react';
import type { Step } from '../shared/trace';
import { SPEEDS } from './usePlayback';

interface Props {
  steps: Step[];
  step: number;
  setStep: (i: number) => void;
  playing: boolean;
  onTogglePlay: () => void;
  speed: number;
  setSpeed: (s: number) => void;
}

const EVENT_TEXT: Record<Step['event'], string> = {
  call: 'enter',
  line: 'about to run line',
  return: 'return from',
  exception: 'exception at line',
};

export function StepControls({ steps, step, setStep, playing, onTogglePlay, speed, setSpeed }: Props) {
  const last = steps.length - 1;
  const cur = steps[step];
  const go = (i: number) => setStep(Math.max(0, Math.min(last, i)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT') return;
      if (e.key === 'ArrowRight') go(step + 1);
      if (e.key === 'ArrowLeft') go(step - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!cur) return null;
  return (
    <div className="steps">
      <button onClick={() => go(0)} disabled={step === 0} title="First step" aria-label="First step">⏮</button>
      <button onClick={() => go(step - 1)} disabled={step === 0} title="Previous (←)" aria-label="Previous">◀</button>
      <button className="play" onClick={onTogglePlay} title="Play / pause (Space)" aria-label={playing ? 'Pause' : 'Play'}>
        {playing ? '⏸' : '▶'}
      </button>
      <button onClick={() => go(step + 1)} disabled={step === last} title="Next (→)" aria-label="Next">▶|</button>
      <button onClick={() => go(last)} disabled={step === last} title="Last step" aria-label="Last step">⏭</button>
      <input type="range" min={0} max={last} value={step} onChange={(e) => go(Number(e.target.value))} aria-label="Step" />
      <span className="step-label" title={`Step ${step + 1} of ${steps.length}`}>
        {step + 1} / {steps.length}
      </span>
      <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Speed" title="Steps per second">
        {SPEEDS.map((s) => (
          <option key={s} value={s}>{s}×/s</option>
        ))}
      </select>
    </div>
  );
}

/** What the current step is about to do, in words. */
export function stepText(cur: Step): string {
  return cur.event === 'line' || cur.event === 'exception'
    ? `${EVENT_TEXT[cur.event]} ${cur.line}`
    : `${EVENT_TEXT[cur.event]} ${cur.func}()`;
}
