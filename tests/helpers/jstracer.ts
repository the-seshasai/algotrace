// Runs the JavaScript tracer (instrument.ts + runtime.js) in QuickJS under Node.
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import { parseDesign } from '../../src/input/design';
import { toCallArgs } from '../../src/input/manual';
import { parseTestcase } from '../../src/input/parse';
import { isDesign, type MetaParam, type ProblemMeta } from '../../src/shared/metadata';
import type { Trace } from '../../src/shared/trace';
import { runJob } from '../../src/tracer/js/engine';

let mod: Promise<QuickJSWASMModule> | null = null;
const qjs = () => (mod ??= newQuickJSWASMModuleFromVariant(variant));

export async function traceJs(
  code: string,
  method: string,
  params: MetaParam[],
  input: string,
  o: { rb?: number; cb?: number; typescript?: boolean; meta?: ProblemMeta } = {},
): Promise<Trace> {
  const args = parseTestcase(params, input);
  if (!args.ok) throw new Error(args.error);
  const spec = o.meta ? toCallArgs(o.meta, args.value) : args.value;
  const job = { id: 1, code, methodName: method, args: spec, recordBudget: o.rb ?? 50_000, countBudget: o.cb ?? 5_000_000, typescript: !!o.typescript };
  return JSON.parse(runJob(await qjs(), job)) as Trace;
}

export async function traceJsDesign(code: string, meta: ProblemMeta, input: string, o: { rb?: number; cb?: number; typescript?: boolean } = {}): Promise<Trace> {
  if (!isDesign(meta)) throw new Error('not design');
  const call = parseDesign(meta, input);
  if (!call.ok) throw new Error(call.error);
  const job = { id: 1, code, methodName: '', args: [], design: call.value, recordBudget: o.rb ?? 50_000, countBudget: o.cb ?? 5_000_000, typescript: !!o.typescript };
  return JSON.parse(runJob(await qjs(), job)) as Trace;
}

export const js = (...lines: string[]) => lines.join('\n') + '\n';
