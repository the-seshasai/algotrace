import type { CSSProperties } from 'react';

const r = (n: number) => Math.round(n * 10) / 10;

/** Every edge is one cubic segment, so CSS can animate `d` between any two edges. */
export function cubic(x1: number, y1: number, c1x: number, c1y: number, c2x: number, c2y: number, x2: number, y2: number): string {
  return `M ${r(x1)} ${r(y1)} C ${r(c1x)} ${r(c1y)}, ${r(c2x)} ${r(c2y)}, ${r(x2)} ${r(y2)}`;
}

export function straight(x1: number, y1: number, x2: number, y2: number): string {
  return cubic(x1, y1, x1 + (x2 - x1) / 3, y1 + (y2 - y1) / 3, x1 + (2 * (x2 - x1)) / 3, y1 + (2 * (y2 - y1)) / 3, x2, y2);
}

/** Inline style that animates the path shape (Chrome supports CSS `d`). */
export function pathStyle(d: string): CSSProperties {
  return { d: `path("${d}")` } as CSSProperties;
}

export function translate(x: number, y: number): CSSProperties {
  return { transform: `translate(${r(x)}px, ${r(y)}px)` };
}

export function clip(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
