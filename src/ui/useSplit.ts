// Code | tab split: the code pane's share of the width (dragged, remembered) and the
// Expand toggle that hides the code so the tab fills the panel.
import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

const FRAC_KEY = 'lcvd.splitFrac';
const EXPAND_KEY = 'lcvd.expanded';
const MIN = 0.2;
const MAX = 0.75;
export const clampFrac = (f: number) => Math.min(MAX, Math.max(MIN, f));

function load(): number {
  const f = Number(localStorage.getItem(FRAC_KEY));
  return Number.isFinite(f) && f > 0 ? clampFrac(f) : 0.42;
}

export function useSplit() {
  const [frac, setFracState] = useState(load);
  const [expanded, setExpandedState] = useState(() => localStorage.getItem(EXPAND_KEY) === 'on');
  const box = useRef<HTMLDivElement | null>(null);
  const dragging = useRef(false);

  const setFrac = useCallback((f: number) => {
    const c = clampFrac(f);
    setFracState(c);
    localStorage.setItem(FRAC_KEY, String(c));
  }, []);
  const setExpanded = useCallback((on: boolean) => {
    setExpandedState(on);
    localStorage.setItem(EXPAND_KEY, on ? 'on' : 'off');
  }, []);

  const divider = {
    role: 'separator',
    tabIndex: 0,
    'aria-orientation': 'vertical' as const,
    'aria-label': 'Resize the code pane',
    'aria-valuenow': Math.round(frac * 100),
    'aria-valuemin': MIN * 100,
    'aria-valuemax': MAX * 100,
    title: 'Drag to resize (double-click to reset)',
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      dragging.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
      const r = box.current?.getBoundingClientRect();
      if (dragging.current && r && r.width > 0) setFrac((e.clientX - r.left) / r.width);
    },
    onPointerUp: () => (dragging.current = false),
    onPointerCancel: () => (dragging.current = false),
    onDoubleClick: () => setFrac(0.42),
    onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'ArrowLeft') setFrac(frac - 0.03);
      else if (e.key === 'ArrowRight') setFrac(frac + 0.03);
      else return;
      e.preventDefault();
      e.stopPropagation(); // the step bar listens to arrows on the window
    },
  };
  return { frac, expanded, setExpanded, box, divider };
}
