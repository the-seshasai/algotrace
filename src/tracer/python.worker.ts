// Python tracer worker: loads the bundled Pyodide and runs harness.py.
// Pyodide is served from the extension itself (public/pyodide); never a CDN.
import checkerSource from './checker.py?raw';
import harnessSource from './harness.py?raw';
import type { WorkerIn, WorkerOut } from './protocol';

interface PyCallable {
  (...args: unknown[]): unknown;
}
interface Pyodide {
  runPython(code: string): unknown;
  globals: { get(name: string): PyCallable; set(name: string, value: unknown): void };
}
type LoadPyodide = (opts: { indexURL: string; stdout?: (s: string) => void; stderr?: (s: string) => void }) => Promise<Pyodide>;

let runHarness: PyCallable | null = null;
let runDesign: PyCallable | null = null;
let runCheck: PyCallable | null = null;

export const CHECKER_LOADER = `import types as _types
_checker = _types.ModuleType('lcvd_checker')
exec(_CHECKER_SRC, _checker.__dict__)
_checker._TRACE_GETTER = lambda: LAST_TRACE
check = _checker.check
del _CHECKER_SRC`;
let loading: Promise<void> | null = null;

const post = (m: WorkerOut) => self.postMessage(m);

async function init(): Promise<void> {
  const t0 = performance.now();
  const indexURL = new URL('/pyodide/', self.location.href).href;
  const mod = (await import(/* @vite-ignore */ `${indexURL}pyodide.mjs`)) as { loadPyodide: LoadPyodide };
  const py = await mod.loadPyodide({
    indexURL,
    stdout: (s) => console.debug('[py]', s),
    stderr: (s) => console.debug('[py:err]', s),
  });
  py.runPython(harnessSource);
  runHarness = py.globals.get('run');
  runDesign = py.globals.get('run_design');
  // The checker gets its own module namespace (its helpers must not shadow the
  // harness's, e.g. both have a _build) and reads the harness's LAST_TRACE.
  py.globals.set('_CHECKER_SRC', checkerSource);
  py.runPython(CHECKER_LOADER);
  runCheck = py.globals.get('check');
  post({ type: 'ready', ms: Math.round(performance.now() - t0) });
}

function ensureInit(): Promise<void> {
  loading ??= init().catch((e: unknown) => {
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
    try {
      await ensureInit();
      post({ type: 'check_result', id: msg.id, json: runCheck!(JSON.stringify(msg.exprs)) as string });
    } catch (e) {
      post({ type: 'check_result', id: msg.id, json: JSON.stringify({ error: e instanceof Error ? e.message : String(e) }) });
    }
    return;
  }
  const { job } = msg;
  try {
    await ensureInit();
    const t0 = performance.now();
    const traceJson = (
      job.design
        ? runDesign!(job.code, JSON.stringify(job.design), job.recordBudget, job.countBudget)
        : runHarness!(job.code, job.methodName, JSON.stringify(job.args), job.recordBudget, job.countBudget)
    ) as string;
    post({ type: 'result', id: job.id, traceJson, ms: Math.round(performance.now() - t0) });
  } catch (e) {
    post({ type: 'run_error', id: job.id, error: e instanceof Error ? e.message : String(e) });
  }
};
