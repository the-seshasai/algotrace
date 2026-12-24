// Runs one trace job in a fresh QuickJS context: runtime.js, then the instrumented solution,
// then __t.run / __t.runDesign. Shared by javascript.worker.ts and the Node tests.
import { shouldInterruptAfterDeadline, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import type { Trace } from '../../shared/trace';
import type { TraceJob } from '../protocol';
import { instrument, InstrumentError } from './instrument';
import runtimeSource from './runtime.js?raw';
import { stripTypes } from './strip';

const MEMORY_LIMIT = 256 * 1024 * 1024;
const STACK_LIMIT = 4 * 1024 * 1024;

function errorTrace(error: string): string {
  const t: Trace = { version: 3, language: 'javascript', status: 'exception', steps: [], totalLineEvents: 0, lineCounts: {}, callCounts: {}, error };
  return JSON.stringify(t);
}

/** Instrumented code plus the line that hands its top-level names to the runtime. */
export function prepare(code: string, typescript: boolean): { code: string } | { error: string } {
  try {
    const js = typescript ? stripTypes(code) : code;
    const r = instrument(js);
    const names = r.exports.filter((n) => /^[A-Za-z_$][\w$]*$/.test(n));
    const exp = `;__t.exp({${names.map((n) => `${JSON.stringify(n)}:typeof ${n}==='undefined'?undefined:${n}`).join(',')}});`;
    return { code: r.code + '\n' + exp };
  } catch (e) {
    if (e instanceof InstrumentError) return { error: e.message };
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** Safety net only: the line budget normally stops runaway code long before this. */
export const ENGINE_DEADLINE_MS = 40_000;

export function runJob(QuickJS: QuickJSWASMModule, job: TraceJob & { typescript?: boolean }, deadlineMs = ENGINE_DEADLINE_MS): string {
  const prepared = prepare(job.code, !!job.typescript);
  if ('error' in prepared) return errorTrace(prepared.error);

  const rt = QuickJS.newRuntime();
  rt.setMemoryLimit(MEMORY_LIMIT);
  rt.setMaxStackSize(STACK_LIMIT);
  // Code that never reaches a hook (e.g. a huge built-in call) is interrupted at the deadline.
  rt.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + deadlineMs));
  const vm = rt.newContext();
  try {
    const evalOrError = (src: string, file: string): string | null => {
      const r = vm.evalCode(src, file);
      if (r.error) {
        const err = vm.dump(r.error) as { name?: string; message?: string; stack?: string } | string;
        r.error.dispose();
        if (typeof err === 'string') return err;
        const line = /:(\d+)(?::\d+)?\)?\s*$/m.exec(err.stack ?? '')?.[1];
        return `${err.name ?? 'Error'}: ${err.message ?? ''}${line ? ` (line ${line})` : ''}`;
      }
      r.value.dispose();
      return null;
    };
    const rtErr = evalOrError(runtimeSource, 'algotrace-runtime.js');
    if (rtErr) return errorTrace(`Internal error loading the JavaScript runtime: ${rtErr}`);
    // The solution's top level runs untraced, like Python's module exec.
    const userErr = evalOrError(prepared.code, 'solution.js');
    if (userErr) return errorTrace(userErr);
    const call = job.design ? '__t.runDesign' : '__t.run';
    const r = vm.evalCode(`${call}(${JSON.stringify(JSON.stringify(job))})`, 'algotrace-call.js');
    if (r.error) {
      const err = vm.dump(r.error) as { message?: string } | string;
      r.error.dispose();
      const msg = typeof err === 'string' ? err : (err.message ?? String(err));
      // Out of memory / stack inside QuickJS itself.
      return errorTrace(`The run stopped: ${msg}`);
    }
    const out = vm.getString(r.value);
    r.value.dispose();
    return out;
  } finally {
    vm.dispose();
    rt.dispose();
  }
}
