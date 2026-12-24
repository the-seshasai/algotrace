// Shared test helper: run harness.py inside the npm Pyodide and return a parsed Trace.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPyodide } from 'pyodide';
import { parseTestcase } from '../../src/input/parse';
import type { MetaParam } from '../../src/shared/metadata';
import type { Trace } from '../../src/shared/trace';

type Run = (code: string, method: string, args: string, rb: number, cb: number) => string;
let runHarness: Promise<Run> | null = null;
let runCheck: ((exprs: string) => string) | null = null;
let runDesignFn: ((code: string, design: string, rb: number, cb: number) => string) | null = null;

export const root = join(__dirname, '..', '..');

function harness(): Promise<Run> {
  runHarness ??= (async () => {
    const py = await loadPyodide({ stdout: () => {}, stderr: () => {} });
    py.runPython(readFileSync(join(root, 'src', 'tracer', 'harness.py'), 'utf8'));
    // Same wiring as python.worker.ts: the checker reads the harness's LAST_TRACE.
    py.globals.set('_CHECKER_SRC', readFileSync(join(root, 'src', 'tracer', 'checker.py'), 'utf8'));
    py.runPython(`import types as _types
_checker = _types.ModuleType('lcvd_checker')
exec(_CHECKER_SRC, _checker.__dict__)
_checker._TRACE_GETTER = lambda: LAST_TRACE
check = _checker.check
del _CHECKER_SRC`);
    runCheck = py.globals.get('check') as (exprs: string) => string;
    runDesignFn = py.globals.get('run_design') as typeof runDesignFn;
    return py.globals.get('run') as Run;
  })();
  return runHarness;
}

export async function trace(
  code: string,
  method: string,
  params: MetaParam[],
  input: string,
  rb = 50_000,
  cb = 5_000_000,
): Promise<Trace> {
  const args = parseTestcase(params, input);
  if (!args.ok) throw new Error(args.error);
  const run = await harness();
  return JSON.parse(run(code, method, JSON.stringify(args.value), rb, cb)) as Trace;
}

export const fixture = (f: string) => readFileSync(join(root, 'tests', 'fixtures', f), 'utf8');

/** Joins lines so test code reads like a Python file. */
export const py = (...lines: string[]) => lines.join('\n') + '\n';

/** Runs harness.py with already-built ArgSpecs (what TracerClient.run does in the browser). */
export async function runSpecs(code: string, method: string, argsJson: string, rb: number, cb: number): Promise<Trace> {
  const run = await harness();
  return JSON.parse(run(code, method, argsJson, rb, cb)) as Trace;
}

/** Invariant check against the last traced run (like TracerClient.checkInvariants). */
export async function checkLast(exprs: string[]): Promise<{ results: import('../../src/tracer/protocol').InvariantResult[]; steps: number }> {
  await harness();
  return JSON.parse(runCheck!(JSON.stringify(exprs)));
}

/** Runs harness.run_design on a two-line design test case (what TracerClient.run does with `design`). */
export async function traceDesign(
  code: string,
  meta: import('../../src/shared/metadata').ProblemMeta,
  input: string,
  rb = 50_000,
  cb = 5_000_000,
): Promise<Trace> {
  const { isDesign } = await import('../../src/shared/metadata');
  const { parseDesign } = await import('../../src/input/design');
  if (!isDesign(meta)) throw new Error('not a design problem');
  const call = parseDesign(meta, input);
  if (!call.ok) throw new Error(call.error);
  await harness();
  return JSON.parse(runDesignFn!(code, JSON.stringify(call.value), rb, cb)) as Trace;
}

/** Runs harness.run_design with an already-parsed DesignCall (what TracerClient.run does). */
export async function runDesignSpecs(code: string, designJson: string, rb: number, cb: number): Promise<Trace> {
  await harness();
  return JSON.parse(runDesignFn!(code, designJson, rb, cb)) as Trace;
}
