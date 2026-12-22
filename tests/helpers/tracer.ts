// Shared test helper: run harness.py inside the npm Pyodide and return a parsed Trace.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPyodide } from 'pyodide';
import { parseTestcase } from '../../src/input/parse';
import type { MetaParam } from '../../src/shared/metadata';
import type { Trace } from '../../src/shared/trace';

type Run = (code: string, method: string, args: string, rb: number, cb: number) => string;
let runHarness: Promise<Run> | null = null;

export const root = join(__dirname, '..', '..');

function harness(): Promise<Run> {
  runHarness ??= (async () => {
    const py = await loadPyodide({ stdout: () => {}, stderr: () => {} });
    py.runPython(readFileSync(join(root, 'src', 'tracer', 'harness.py'), 'utf8'));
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
