// Complexity probe: runs the solution on generated inputs of growing size (counting
// only, no snapshots) and returns n -> line runs. Orchestration only; the fitting is
// pure analysis in src/analysis/complexity.ts.
import { generateCase, PATTERNS, sizePlan, type Pattern, type SizePlan } from '../analysis/inputGen';
import type { ProbePoint } from '../analysis/complexity';
import { toCallArgs } from '../input/manual';
import { parseTestcase } from '../input/parse';
import type { Constraints } from '../leetcode/constraints';
import type { ProblemMeta } from '../shared/metadata';
import type { RunOutcome, RunOptions } from './client';

export interface ProbeRunner {
  run(opts: RunOptions): Promise<RunOutcome>;
}

export interface ProbeOptions {
  code: string;
  /** Which tracer runs the code (default Python). */
  lang?: import('../leetcode/language').CodeLang;
  meta: ProblemMeta;
  constraints: Constraints;
  perRunBudget?: number; // line runs per probe run
  totalMs?: number; // stop starting new runs after this long
  onProgress?: (p: ProbeProgress) => void;
  isCancelled?: () => boolean;
}

export interface ProbeProgress {
  points: ProbePoint[];
  current: number | null; // n being measured
}

export interface ProbeResult {
  plan: SizePlan | null;
  points: ProbePoint[];
  errors: string[];
  stopped: 'done' | 'capped' | 'time' | 'cancelled' | 'no_plan' | 'invalid_inputs';
}

/** Sizes to try: doubling from 8, or evenly spaced when the limit is small (e.g. n <= 30). */
export function probeSizes(maxN: number): number[] {
  if (maxN <= 64) {
    const lo = Math.max(1, Math.floor(maxN / 4));
    const steps = Math.min(8, maxN - lo + 1);
    return [...new Set(Array.from({ length: steps }, (_, i) => Math.round(lo + ((maxN - lo) * i) / Math.max(1, steps - 1))))];
  }
  const out: number[] = [];
  for (let n = 8; n < maxN; n *= 2) out.push(n);
  out.push(maxN);
  return out;
}

export async function runProbe(runner: ProbeRunner, o: ProbeOptions): Promise<ProbeResult> {
  const params = o.meta.params ?? [];
  const plan = sizePlan(params, o.constraints);
  if (!plan || !o.meta.name) return { plan, points: [], errors: [], stopped: 'no_plan' };
  const budget = o.perRunBudget ?? 2_000_000;
  const deadline = Date.now() + (o.totalMs ?? 12_000);
  const points: ProbePoint[] = [];
  const errors: string[] = [];

  for (const n of probeSizes(plan.maxN)) {
    if (o.isCancelled?.()) return { plan, points, errors, stopped: 'cancelled' };
    if (Date.now() > deadline) return { plan, points, errors, stopped: 'time' };
    o.onProgress?.({ points: [...points], current: n });
    let worst: ProbePoint | null = null;
    for (const pattern of PATTERNS as Pattern[]) {
      if (o.isCancelled?.()) return { plan, points, errors, stopped: 'cancelled' };
      let testcase: string;
      try {
        testcase = generateCase(params, o.constraints, plan, n, pattern);
      } catch (e) {
        errors.push(String(e instanceof Error ? e.message : e));
        return { plan, points, errors, stopped: 'invalid_inputs' };
      }
      const parsed = parseTestcase(params, testcase);
      if (!parsed.ok) {
        errors.push(parsed.error);
        continue;
      }
      const out = await runner.run({
        code: o.code,
        ...(o.lang ? { language: o.lang.language, typescript: o.lang.typescript, c: !!o.lang.c } : {}),
        methodName: o.meta.name,
        args: toCallArgs(o.meta, parsed.value),
        recordBudget: 0,
        countBudget: budget,
        timeoutMs: 15_000,
      });
      if (!out.ok) {
        errors.push(out.error);
        continue;
      }
      if (out.trace.status === 'exception') {
        errors.push(`n=${n} (${pattern}): ${out.trace.error?.split('\n').at(-1) ?? 'exception'}`);
        continue;
      }
      const p: ProbePoint = { n, events: out.trace.totalLineEvents, capped: out.trace.status === 'step_limit' };
      if (!worst || p.events > worst.events) worst = p;
      if (p.capped) break; // already over budget; other patterns can't tell us more
    }
    if (!worst) {
      // Every pattern failed at this size: the generated inputs don't fit this problem.
      return { plan, points, errors, stopped: points.length ? 'done' : 'invalid_inputs' };
    }
    points.push(worst);
    o.onProgress?.({ points: [...points], current: null });
    if (worst.capped) return { plan, points, errors, stopped: 'capped' };
  }
  return { plan, points, errors, stopped: 'done' };
}
