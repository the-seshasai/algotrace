// Growth estimate from probe runs (n -> line runs). Pure.

export interface ProbePoint {
  n: number;
  events: number; // line runs (worst pattern at this n)
  capped: boolean; // hit the per-run budget, so the true value is higher
}

export type ComplexityLabel = 'O(1)' | 'O(log n)' | 'O(n)' | 'O(n log n)' | 'O(n²)' | 'O(n³)' | 'O(2ⁿ)' | string;

export interface ComplexityEstimate {
  label: ComplexityLabel;
  exponent: number | null; // log-log slope (null for exponential)
  exponential: boolean;
  projectedAtMax: number | null; // line runs at maxN
  maxN: number;
  verdict: 'ok' | 'risky' | 'too_slow' | 'unknown';
  usedPoints: number;
}

import type { Language } from '../shared/trace';

/** Rough limits for line runs on LeetCode's CPython (whole test, not per line). */
export const LIMITS = { ok: 1e7, risky: 1e8 };

/**
 * Per language. LeetCode runs JavaScript/TypeScript on V8, which runs simple lines far faster
 * than CPython; 10x is a deliberately cautious estimate, not a measurement.
 */
export function limitsFor(lang: Language | undefined): { ok: number; risky: number } {
  if (lang === 'javascript') return { ok: 1e8, risky: 1e9 };
  // Native C++: roughly 30x CPython per line; also a cautious estimate, not a measurement.
  if (lang === 'cpp') return { ok: 3e8, risky: 3e9 };
  return LIMITS;
}

function linreg(xs: number[], ys: number[]): { slope: number; intercept: number; r2: number } {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
    syy += (ys[i]! - my) ** 2;
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  const r2 = syy === 0 ? 1 : (sxy * sxy) / (sxx * syy);
  return { slope, intercept: my - slope * mx, r2 };
}

export function labelFor(k: number): ComplexityLabel {
  if (k < 0.2) return 'O(1)';
  if (k < 0.6) return 'O(log n)';
  if (k < 1.12) return 'O(n)';
  if (k < 1.5) return 'O(n log n)';
  if (k < 2.5) return 'O(n²)';
  if (k < 3.5) return 'O(n³)';
  return `O(n^${k.toFixed(1)})`;
}

export function verdictFor(events: number | null, lang?: Language): ComplexityEstimate['verdict'] {
  if (events === null || !Number.isFinite(events)) return 'unknown';
  const L = limitsFor(lang);
  return events <= L.ok ? 'ok' : events <= L.risky ? 'risky' : 'too_slow';
}

export function estimateComplexity(points: ProbePoint[], maxN: number, lang?: Language): ComplexityEstimate | null {
  const sorted = [...points].sort((a, b) => a.n - b.n);
  // Ignore tiny runs dominated by constant setup, and capped runs (only lower bounds).
  const usable = sorted.filter((p) => !p.capped && p.events >= 20);
  const fit = usable.slice(-6);
  const firstCapped = sorted.find((p) => p.capped);
  if (fit.length < 2) {
    if (firstCapped) {
      return { label: 'too fast-growing to measure', exponent: null, exponential: false, projectedAtMax: Infinity, maxN, verdict: 'too_slow', usedPoints: fit.length };
    }
    return null;
  }
  const xs = fit.map((p) => Math.log(p.n));
  const ys = fit.map((p) => Math.log(p.events));
  const power = linreg(xs, ys);
  const expo = linreg(fit.map((p) => p.n), ys); // log(events) linear in n
  // Exponential: semi-log fits better and doubling n multiplies the work by far more than n^3 would.
  const last = fit.at(-1)!;
  const prev = fit.at(-2)!;
  const ratio = last.events / prev.events;
  const exponential = expo.r2 > power.r2 + 0.01 && power.slope > 3 && ratio > (last.n / prev.n) ** 3;

  let projected: number;
  if (maxN <= last.n) {
    const exact = sorted.find((p) => p.n >= maxN && !p.capped);
    projected = exact ? exact.events : last.events;
  } else if (exponential) {
    projected = Math.exp(expo.intercept + expo.slope * maxN);
  } else {
    projected = last.events * (maxN / last.n) ** Math.max(0, power.slope);
  }
  if (firstCapped && firstCapped.n <= maxN) projected = Math.max(projected, firstCapped.events);
  return {
    label: exponential ? 'O(2ⁿ)' : labelFor(power.slope),
    exponent: exponential ? null : power.slope,
    exponential,
    projectedAtMax: projected,
    maxN,
    verdict: verdictFor(projected, lang),
    usedPoints: fit.length,
  };
}
