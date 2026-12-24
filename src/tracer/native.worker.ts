// C/C++ tracer worker: Clang compiled to WebAssembly (bundled in the extension under /clang,
// never a CDN) compiles the instrumented solution, which then runs as WASI WebAssembly.
// Same protocol as the other workers.
import { Language, Parser } from 'web-tree-sitter';
import cHeader from './native/algotrace_c.h?raw';
import runtimeHeader from './native/algotrace.hpp?raw';
import kindsHeader from './native/algotrace_kinds.h?raw';
import { runCppJob, runNativeJob, type CppToolchain } from './native/engine';
import type { WorkerIn, WorkerOut } from './protocol';

let loading: Promise<CppToolchain> | null = null;
const post = (m: WorkerOut) => self.postMessage(m);
const asset = (p: string) => new URL(p, self.location.href).href;

function ensureInit(): Promise<CppToolchain> {
  loading ??= (async () => {
    const t0 = performance.now();
    const clang = (await import(/* @vite-ignore */ asset('/clang/bundle.js'))) as { runClang: CppToolchain['runClang'] };
    await Parser.init({ locateFile: () => asset('/tree-sitter/tree-sitter.wasm') });
    const parser = new Parser();
    parser.setLanguage(await Language.load(asset('/tree-sitter/tree-sitter-cpp.wasm')));
    const parserC = new Parser();
    parserC.setLanguage(await Language.load(asset('/tree-sitter/tree-sitter-c.wasm')));
    const bytes = async (p: string) => new Uint8Array(await (await fetch(asset(p))).arrayBuffer());
    const [pch, runtimeObject] = await Promise.all([bytes('/clang/pre.h.pch'), bytes('/clang/algotrace_rt.o')]);
    const tc: CppToolchain = { runClang: clang.runClang, parser, parserC, pch, runtimeObject, runtimeHeader, kindsHeader, cHeader };
    // Warm up: the first compile loads and compiles the 71 MB compiler module.
    await runCppJob(tc, { id: 0, code: 'class Solution { public: int f(int n) { return n; } };', methodName: 'f', args: [{ name: 'n', type: { kind: 'prim', name: 'integer' }, raw: '1' }], recordBudget: 0, countBudget: 100 });
    post({ type: 'ready', ms: Math.round(performance.now() - t0) });
    return tc;
  })().catch((e: unknown) => {
    loading = null;
    post({ type: 'init_error', error: e instanceof Error ? e.message : String(e) });
    throw e;
  });
  return loading;
}

self.onmessage = async (ev: MessageEvent<WorkerIn>) => {
  const msg = ev.data;
  if (msg.type === 'init') {
    await ensureInit().catch(() => undefined);
    return;
  }
  if (msg.type === 'check') {
    post({ type: 'check_result', id: msg.id, json: JSON.stringify({ error: 'Invariants for C/C++ are not available yet.' }) });
    return;
  }
  const { job } = msg;
  try {
    const tc = await ensureInit();
    const t0 = performance.now();
    const traceJson = await runNativeJob(tc, job, job.c ? 'c' : 'cpp');
    post({ type: 'result', id: job.id, traceJson, ms: Math.round(performance.now() - t0) });
  } catch (e) {
    post({ type: 'run_error', id: job.id, error: e instanceof Error ? e.message : String(e) });
  }
};
