// Runs the C++ tracer (instrument -> in-browser Clang -> WASI) under Node, with the
// precompiled header that scripts/build-clang-assets.mjs builds into public/clang.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Language, Parser } from 'web-tree-sitter';
import { parseDesign } from '../../src/input/design';
import { toCallArgs } from '../../src/input/manual';
import { parseTestcase } from '../../src/input/parse';
import { isDesign, type MetaParam, type ProblemMeta } from '../../src/shared/metadata';
import type { Trace } from '../../src/shared/trace';
import { runCppJob, runNativeJob, type CppToolchain } from '../../src/tracer/native/engine';

const root = join(__dirname, '..', '..');
let tc: Promise<CppToolchain> | null = null;
export function toolchain(): Promise<CppToolchain> {
  tc ??= (async () => {
    const { runClang } = (await import('@yowasp/clang')) as unknown as { runClang: CppToolchain['runClang'] };
    await Parser.init();
    const parser = new Parser();
    parser.setLanguage(await Language.load(join(root, 'public', 'tree-sitter', 'tree-sitter-cpp.wasm')));
    const parserC = new Parser();
    parserC.setLanguage(await Language.load(join(root, 'public', 'tree-sitter', 'tree-sitter-c.wasm')));
    return {
      runClang,
      parser,
      parserC,
      pch: new Uint8Array(readFileSync(join(root, 'public', 'clang', 'pre.h.pch'))),
      runtimeObject: new Uint8Array(readFileSync(join(root, 'public', 'clang', 'algotrace_rt.o'))),
      runtimeHeader: readFileSync(join(root, 'src', 'tracer', 'native', 'algotrace.hpp'), 'utf8'),
      kindsHeader: readFileSync(join(root, 'src', 'tracer', 'native', 'algotrace_kinds.h'), 'utf8'),
      cHeader: readFileSync(join(root, 'src', 'tracer', 'native', 'algotrace_c.h'), 'utf8'),
    };
  })();
  return tc;
}

export async function traceCpp(code: string, method: string, params: MetaParam[], input: string, o: { rb?: number; cb?: number; meta?: ProblemMeta } = {}): Promise<Trace> {
  const args = parseTestcase(params, input);
  if (!args.ok) throw new Error(args.error);
  const spec = o.meta ? toCallArgs(o.meta, args.value) : args.value;
  return JSON.parse(await runCppJob(await toolchain(), { id: 1, code, methodName: method, args: spec, recordBudget: o.rb ?? 50_000, countBudget: o.cb ?? 5_000_000 })) as Trace;
}

export async function traceCppDesign(code: string, meta: ProblemMeta, input: string, o: { rb?: number; cb?: number } = {}): Promise<Trace> {
  if (!isDesign(meta)) throw new Error('not design');
  const call = parseDesign(meta, input);
  if (!call.ok) throw new Error(call.error);
  return JSON.parse(await runCppJob(await toolchain(), { id: 1, code, methodName: '', args: [], design: call.value, recordBudget: o.rb ?? 50_000, countBudget: o.cb ?? 5_000_000 })) as Trace;
}

export const cpp = (...lines: string[]) => lines.join('\n') + '\n';

export async function traceC(code: string, method: string, params: MetaParam[], input: string, o: { rb?: number; cb?: number } = {}): Promise<Trace> {
  const args = parseTestcase(params, input);
  if (!args.ok) throw new Error(args.error);
  return JSON.parse(await runNativeJob(await toolchain(), { id: 1, code, methodName: method, args: args.value, recordBudget: o.rb ?? 50_000, countBudget: o.cb ?? 5_000_000 }, 'c')) as Trace;
}

export async function traceCDesign(code: string, meta: ProblemMeta, input: string): Promise<Trace> {
  if (!isDesign(meta)) throw new Error('not design');
  const call = parseDesign(meta, input);
  if (!call.ok) throw new Error(call.error);
  return JSON.parse(await runNativeJob(await toolchain(), { id: 1, code, methodName: '', args: [], design: call.value, recordBudget: 50_000, countBudget: 5_000_000 }, 'c')) as Trace;
}
