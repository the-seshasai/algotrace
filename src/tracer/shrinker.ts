// Runs your code and the reference side by side, and shrinks a failing input.
// Orchestration only: candidates come from analysis/shrink.ts, comparison from
// analysis/values.ts.
import { designShrinkCandidates, inputSize, shrinkCandidates } from '../analysis/shrink';
import { plainEqual, toPlain, type Plain } from '../analysis/values';
import { parseDesign } from '../input/design';
import { toCallArgs } from '../input/manual';
import { parseTestcase } from '../input/parse';
import type { Constraints } from '../leetcode/constraints';
import type { CodeLang } from '../leetcode/language';
import { isDesign, type ProblemMeta } from '../shared/metadata';
import type { DesignCall } from '../input/design';
import type { ArgSpec } from '../input/parse';
import type { Trace } from '../shared/trace';
import type { ProbeRunner } from './probe';

export type InvalidCause = 'input' | 'reference' | 'reference_slow' | 'slow';

export type Outcome =
  | { kind: 'differs'; user: Plain; ref: Plain }
  | { kind: 'crash'; error: string; ref: Plain }
  | { kind: 'same'; user: Plain }
  | { kind: 'invalid'; why: string; cause: InvalidCause };

export interface JudgeInput {
  code: string;
  reference: string;
  /** Languages of the code and of the reference (they may differ: JS code, Python reference). Default Python. */
  codeLang?: CodeLang;
  refLang?: CodeLang;
  meta: ProblemMeta;
  unordered: boolean;
}

const BUDGET = 300_000;

function resultOf(t: Trace): Plain {
  return t.result ? toPlain(t.result, t.resultHeap ?? {}) : null;
}

function lastLine(s: string | undefined): string {
  return (s ?? '').trim().split('\n').at(-1) ?? '';
}

export async function judgeOnce(runner: ProbeRunner, j: JudgeInput, testcase: string): Promise<Outcome> {
  let call: { methodName: string; args: ArgSpec[]; design?: DesignCall };
  if (isDesign(j.meta)) {
    const d = parseDesign(j.meta, testcase);
    if (!d.ok) return { kind: 'invalid', why: d.error, cause: 'input' };
    call = { methodName: '', args: [], design: d.value };
  } else {
    const parsed = parseTestcase(j.meta.params ?? [], testcase);
    if (!parsed.ok) return { kind: 'invalid', why: parsed.error, cause: 'input' };
    call = { methodName: j.meta.name!, args: toCallArgs(j.meta, parsed.value) };
  }
  const opts = { ...call, recordBudget: 0, countBudget: BUDGET, timeoutMs: 10_000 };
  const as = (l: CodeLang | undefined) => (l ? { language: l.language, typescript: l.typescript, c: !!l.c } : {});
  const ref = await runner.run({ ...opts, ...as(j.refLang), code: j.reference });
  if (!ref.ok) return { kind: 'invalid', why: `reference: ${ref.error}`, cause: 'reference' };
  if (ref.trace.status !== 'ok') {
    return {
      kind: 'invalid',
      why: `reference ${ref.trace.status === 'exception' ? 'raised' : 'did not finish'}: ${lastLine(ref.trace.error)}`,
      cause: ref.trace.status === 'exception' ? 'reference' : 'reference_slow',
    };
  }
  const refOut = resultOf(ref.trace);
  const user = await runner.run({ ...opts, ...as(j.codeLang), code: j.code });
  if (!user.ok) return { kind: 'invalid', why: user.error, cause: 'slow' };
  if (user.trace.status === 'exception') return { kind: 'crash', error: lastLine(user.trace.error), ref: refOut };
  if (user.trace.status !== 'ok') return { kind: 'invalid', why: 'your code did not finish within the budget', cause: 'slow' };
  const out = resultOf(user.trace);
  return plainEqual(out, refOut, { unordered: j.unordered }) ? { kind: 'same', user: out } : { kind: 'differs', user: out, ref: refOut };
}

/** Design problems: index of the first op whose result differs from the reference's. */
function firstDiffOp(o: Outcome): number | undefined {
  if (o.kind !== 'differs' || !Array.isArray(o.user) || !Array.isArray(o.ref)) return undefined;
  const n = Math.max(o.user.length, o.ref.length);
  for (let i = 0; i < n; i++) if (!plainEqual(o.user[i] ?? null, o.ref[i] ?? null)) return i;
  return undefined;
}

export interface ShrinkProgress {
  runs: number;
  accepted: number;
  size: number;
  best: string;
}

export interface ShrinkResult {
  start: Outcome;
  best: string;
  bestOutcome: Outcome;
  runs: number;
  accepted: number;
  stopped: 'minimal' | 'runs' | 'time' | 'cancelled' | 'not_failing';
}

export interface ShrinkOptions extends JudgeInput {
  constraints: Constraints;
  input: string;
  maxJudges?: number;
  totalMs?: number;
  onProgress?: (p: ShrinkProgress) => void;
  isCancelled?: () => boolean;
}

export async function shrinkInput(runner: ProbeRunner, o: ShrinkOptions): Promise<ShrinkResult> {
  const params = o.meta.params ?? [];
  const norm = (tc: string) => tc.split('\n').filter((l) => l.trim() !== '').map((l) => l.trim());
  const start = await judgeOnce(runner, o, o.input);
  let runs = 1;
  if (start.kind !== 'differs' && start.kind !== 'crash') {
    return { start, best: o.input, bestOutcome: start, runs, accepted: 0, stopped: 'not_failing' };
  }
  const maxJudges = o.maxJudges ?? 150;
  const deadline = Date.now() + (o.totalMs ?? 20_000);
  let best = norm(o.input);
  let bestOutcome: Outcome = start;
  let accepted = 0;
  const tried = new Set<string>([best.join('\n')]);

  for (;;) {
    let improved = false;
    const candidates = isDesign(o.meta)
      ? designShrinkCandidates(best, firstDiffOp(bestOutcome))
      : shrinkCandidates(params, best, o.constraints);
    for (const cand of candidates) {
      const key = cand.join('\n');
      if (tried.has(key)) continue;
      tried.add(key);
      if (o.isCancelled?.()) return { start, best: best.join('\n'), bestOutcome, runs, accepted, stopped: 'cancelled' };
      if (runs >= maxJudges) return { start, best: best.join('\n'), bestOutcome, runs, accepted, stopped: 'runs' };
      if (Date.now() > deadline) return { start, best: best.join('\n'), bestOutcome, runs, accepted, stopped: 'time' };
      const out = await judgeOnce(runner, o, key);
      runs++;
      if (out.kind === start.kind) {
        best = cand;
        bestOutcome = out;
        accepted++;
        improved = true;
        o.onProgress?.({ runs, accepted, size: inputSize(best), best: key });
        break; // restart candidates from the smaller input
      }
      if (runs % 10 === 0) o.onProgress?.({ runs, accepted, size: inputSize(best), best: best.join('\n') });
    }
    if (!improved) return { start, best: best.join('\n'), bestOutcome, runs, accepted, stopped: 'minimal' };
  }
}

// ---- edge cases ----

export interface EdgeRun {
  name: string;
  testcase: string;
  outcome: Outcome;
}

export async function runEdgeCases(
  runner: ProbeRunner,
  j: JudgeInput,
  cases: { name: string; testcase: string }[],
  o: { onProgress?: (done: EdgeRun[]) => void; isCancelled?: () => boolean } = {},
): Promise<EdgeRun[]> {
  const done: EdgeRun[] = [];
  for (const c of cases) {
    if (o.isCancelled?.()) break;
    done.push({ ...c, outcome: await judgeOnce(runner, j, c.testcase) });
    o.onProgress?.([...done]);
  }
  return done;
}
