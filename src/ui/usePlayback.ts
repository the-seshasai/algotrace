import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';

export const SPEEDS = [1, 2, 4, 8, 16, 30] as const; // steps per second

export function usePlayback(count: number, step: number, setStep: Dispatch<SetStateAction<number>>) {
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(4);
  const last = count - 1;

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      setStep((s) => {
        if (s >= last) {
          setPlaying(false);
          return s;
        }
        return s + 1;
      });
    }, 1000 / speed);
    return () => clearInterval(id);
  }, [playing, speed, last, setStep]);

  useEffect(() => setPlaying(false), [count]); // new trace: stop

  const toggle = useCallback(() => {
    setPlaying((p) => {
      if (!p && step >= last) setStep(0); // replay from the start
      return !p;
    });
  }, [step, last, setStep]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (e.key !== ' ' || tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT' || tag === 'BUTTON') return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggle]);

  /** Transition length: shorter at high speed so animations never lag behind. */
  const animMs = Math.min(350, Math.round(700 / speed));
  return { playing, setPlaying, toggle, speed, setSpeed, animMs };
}
