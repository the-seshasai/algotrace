// Which lines ran the most. Pure.
import type { Trace } from '../shared/trace';

export interface HotLine {
  line: number;
  count: number;
  share: number; // of all line runs, 0..1
}

export function hotLines(trace: Pick<Trace, 'lineCounts' | 'totalLineEvents'>, top = 3): HotLine[] {
  const total = Math.max(1, trace.totalLineEvents);
  return Object.entries(trace.lineCounts)
    .map(([line, count]) => ({ line: Number(line), count, share: count / total }))
    .sort((a, b) => b.count - a.count || a.line - b.line)
    .slice(0, top);
}

/** Heat level 0..5 per line on a log scale relative to the hottest line (0 = never ran). */
export function heatLevels(trace: Pick<Trace, 'lineCounts'>): Map<number, number> {
  const counts = Object.entries(trace.lineCounts).map(([l, c]) => [Number(l), c] as const);
  const max = Math.max(1, ...counts.map(([, c]) => c));
  const out = new Map<number, number>();
  for (const [line, c] of counts) {
    if (c <= 0) continue;
    const level = max === 1 ? 1 : 1 + Math.round((4 * Math.log(c)) / Math.log(max));
    out.set(line, Math.min(5, Math.max(1, level)));
  }
  return out;
}
