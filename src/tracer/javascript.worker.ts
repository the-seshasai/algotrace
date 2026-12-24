// JavaScript/TypeScript tracer worker: QuickJS (WebAssembly, bundled with the extension; never
// a CDN) runs the instrumented solution. Same protocol as python.worker.ts.
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import { runJob } from './js/engine';
import type { WorkerIn, WorkerOut } from './protocol';

let loading: Promise<QuickJSWASMModule> | null = null;
const post = (m: WorkerOut) => self.postMessage(m);

function ensureInit(): Promise<QuickJSWASMModule> {
  loading ??= (async () => {
    const t0 = performance.now();
    const mod = await newQuickJSWASMModuleFromVariant(variant);
    post({ type: 'ready', ms: Math.round(performance.now() - t0) });
    return mod;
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
    post({ type: 'check_result', id: msg.id, json: JSON.stringify({ error: 'Invariants for JavaScript are not available yet.' }) });
    return;
  }
  const { job } = msg;
  try {
    const QuickJS = await ensureInit();
    const t0 = performance.now();
    const traceJson = runJob(QuickJS, job);
    post({ type: 'result', id: job.id, traceJson, ms: Math.round(performance.now() - t0) });
  } catch (e) {
    post({ type: 'run_error', id: job.id, error: e instanceof Error ? e.message : String(e) });
  }
};
