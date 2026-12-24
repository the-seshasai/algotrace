// Runs one C++ trace job: instrument -> compile (in-browser Clang, precompiled header) ->
// run as WASI wasm -> assemble the Trace from the program's trace channel (fd 3) and stdout.
// Shared by native.worker.ts and the Node tests; the toolchain is passed in.
import { ConsoleStdout, File, OpenFile, WASI, WASIProcExit } from '@bjorn3/browser_wasi_shim';
import type { Parser } from 'web-tree-sitter';
import type { DesignOpRecord, HeapObj, Trace, Value } from '../../shared/trace';
import type { TraceJob } from '../protocol';
import config from './config.json';
import { cppDriver } from './driver';
import { bitsAll, preH } from './headers.mjs';
import { CppInstrumentError, instrumentCpp } from './instrument';
import { CDriverError, cDriver } from './driverC';
import { instrumentC } from './instrumentC';

type Tree = { [name: string]: Tree | string | Uint8Array };
export interface CppToolchain {
  runClang: (args: string[], files: Tree, opts?: { stderr?: (b: Uint8Array | null) => void; stdout?: (b: Uint8Array | null) => void }) => Promise<Tree | undefined> | Tree | undefined;
  parser: Parser;
  /** The C grammar (C solutions). */
  parserC?: Parser;
  pch: Uint8Array;
  /** algotrace_rt.o: the runtime's non-template code, compiled at build time. */
  runtimeObject: Uint8Array;
  runtimeHeader: string;
  /** algotrace_kinds.h (shared by the C and C++ runtimes) and algotrace_c.h (the C hooks). */
  kindsHeader: string;
  cHeader: string;
}

const STACK_BYTES = 16 * 1024 * 1024; // wasm-ld's default 64 KB is too shallow for LeetCode recursion

function emptyTrace(): Trace {
  return { version: 3, language: 'cpp', status: 'ok', steps: [], totalLineEvents: 0, lineCounts: {}, callCounts: {} };
}
const errorTrace = (error: string): string => JSON.stringify({ ...emptyTrace(), status: 'exception', error });

/** Clang's diagnostics, cut to what helps: errors in the solution (with line numbers). */
export function clangErrors(stderr: string, methodName: string): string {
  const lines = stderr.split('\n');
  const out: string[] = [];
  for (const l of lines) {
    const m = /^(solution\.cpp|solution\.c|algotrace-main\.cpp):(\d+):(\d+): (error|fatal error): (.*)$/.exec(l);
    if (!m) continue;
    if (m[1] !== 'algotrace-main.cpp') out.push(`Line ${m[2]}: ${m[5]}`);
    else out.push(`Calling \`${methodName || 'your class'}\` failed: ${m[5]} (does the method name and parameter list match the problem's?)`);
    if (out.length >= 6) break;
  }
  return out.length ? `Compile error\n${out.join('\n')}` : `Compile error\n${stderr.trim().split('\n').slice(0, 8).join('\n')}`;
}

/** A trap (WebAssembly RuntimeError) as LeetCode would describe the runtime error. */
export function trapMessage(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/unreachable/.test(msg)) {
    return 'Runtime error: a safety check stopped the program (null pointer, index out of range, signed integer overflow, division by zero, or a function missing its return).';
  }
  if (/out of bounds/.test(msg)) return 'Runtime error: memory access out of bounds.';
  if (/stack|recursion/i.test(msg)) return 'Runtime error: stack overflow (very deep or infinite recursion).';
  return `Runtime error: ${msg}`;
}

export async function runCppJob(tc: CppToolchain, job: TraceJob): Promise<string> {
  return runNativeJob(tc, job, 'cpp');
}

/** Compile C++ (one TU) or C (the solution as C + a C++ driver), returning the wasm or an error trace. */
async function compile(tc: CppToolchain, job: TraceJob, lang: 'cpp' | 'c'): Promise<{ wasm: Uint8Array } | { error: string }> {
  const dec = new TextDecoder();
  let stderr = '';
  const opts = { stderr: (b: Uint8Array | null) => { if (b) stderr += dec.decode(b); }, stdout: () => {} };
  const files: Tree = {
    'pre.h': preH(), 'bits_all.h': bitsAll(config.headers), 'algotrace.hpp': tc.runtimeHeader, 'pre.h.pch': tc.pch,
    'algotrace_rt.o': tc.runtimeObject, 'algotrace_kinds.h': tc.kindsHeader, 'algotrace_c.h': tc.cHeader,
  };
  const link = ['algotrace_rt.o', ...config.flags, `-Wl,-z,stack-size=${STACK_BYTES}`, '-o', 'a.wasm'];
  try {
    if (lang === 'cpp') {
      let code: string;
      try {
        code = instrumentCpp(tc.parser, job.code).code;
      } catch (e) {
        // The parser choked: compile the code as written so Clang can explain the real error.
        if (e instanceof CppInstrumentError && e.parse) code = job.code;
        else return { error: e instanceof CppInstrumentError ? e.message : `Could not prepare the code: ${String(e)}` };
      }
      files['solution.cpp'] = `#line 1 "solution.cpp"\n${code}\n#line 1 "algotrace-main.cpp"\n${cppDriver(job)}`;
      const out = await tc.runClang(['clang++', '-include-pch', 'pre.h.pch', '-include', 'pre.h', 'solution.cpp', ...link], files, opts);
      const wasm = out?.['a.wasm'];
      return wasm instanceof Uint8Array ? { wasm } : { error: clangErrors(stderr, job.methodName) };
    }
    if (!tc.parserC) return { error: 'The C parser is not loaded.' };
    let inst;
    try {
      inst = instrumentC(tc.parserC, job.code);
    } catch (e) {
      if (e instanceof CppInstrumentError && e.parse) {
        // Let Clang explain the syntax error.
        files['solution.c'] = job.code;
        await tc.runClang(['clang', ...config.cflags, '-include', 'algotrace_c.h', '-c', 'solution.c', '-o', 'solution.o'], files, opts);
        return { error: clangErrors(stderr, job.methodName) || 'Syntax error.' };
      }
      return { error: e instanceof CppInstrumentError ? e.message : `Could not prepare the code: ${String(e)}` };
    }
    let driver: string;
    try {
      driver = cDriver(job, inst.functions, inst.typedefs);
    } catch (e) {
      return { error: e instanceof CDriverError ? e.message : String(e) };
    }
    files['solution.c'] = `#line 1 "solution.c"\n${inst.code}`;
    const obj = await tc.runClang(['clang', ...config.cflags, '-include', 'algotrace_c.h', '-c', 'solution.c', '-o', 'solution.o'], files, opts);
    const o = obj?.['solution.o'];
    if (!(o instanceof Uint8Array)) return { error: clangErrors(stderr, job.methodName) };
    files['solution.o'] = o;
    files['main.cpp'] = `#line 1 "algotrace-main.cpp"\n${driver}`;
    const out = await tc.runClang(['clang++', '-include-pch', 'pre.h.pch', '-include', 'pre.h', 'main.cpp', 'solution.o', ...link], files, opts);
    const wasm = out?.['a.wasm'];
    return wasm instanceof Uint8Array ? { wasm } : { error: clangErrors(stderr, job.methodName) };
  } catch {
    return { error: clangErrors(stderr, job.methodName) };
  }
}

export async function runNativeJob(tc: CppToolchain, job: TraceJob, lang: 'cpp' | 'c'): Promise<string> {
  const compiled = await compile(tc, job, lang);
  if ('error' in compiled) return errorTrace(compiled.error);
  const wasm = compiled.wasm;
  const dec = new TextDecoder();

  // ---- run, collecting stdout and trace lines in order
  const trace = emptyTrace();
  const heap: Record<string, HeapObj> = {};
  const ops: DesignOpRecord[] = [];
  let pendingOut = '';
  let buf = '';
  let ended = false;
  const onLine = (l: string) => {
    if (!l) return;
    const m = JSON.parse(l) as { k: string } & Record<string, unknown>;
    const { k, ...rest } = m;
    switch (k) {
      case 'step': {
        const s = rest as unknown as Trace['steps'][number];
        if (pendingOut) {
          s.stdout = pendingOut;
          pendingOut = '';
        }
        trace.steps.push(s);
        break;
      }
      case 'result':
        trace.result = rest.value as Value;
        Object.assign(heap, rest.heap);
        break;
      case 'op':
        ops.push({ name: rest.name as string, args: rest.args as Value[], firstStep: rest.firstStep as number, lastStep: null, result: { t: 'none', v: null } });
        Object.assign(heap, rest.heap);
        break;
      case 'opres':
        if (ops.length) ops[ops.length - 1]!.result = rest.value as Value;
        Object.assign(heap, rest.heap);
        break;
      case 'opend': {
        const op = ops.at(-1);
        if (op) {
          const last = rest.lastStep as number;
          if (op.firstStep === null || last < op.firstStep) {
            op.firstStep = null;
            op.lastStep = null;
          } else op.lastStep = last;
        }
        break;
      }
      case 'end':
        ended = true;
        trace.status = rest.status as Trace['status'];
        trace.totalLineEvents = rest.totalLineEvents as number;
        trace.lineCounts = rest.lineCounts as Trace['lineCounts'];
        trace.callCounts = rest.callCounts as Trace['callCounts'];
        if ((rest.loopStateRepeats as unknown[]).length) trace.loopStateRepeats = rest.loopStateRepeats as Trace['loopStateRepeats'];
        if (rest.error) trace.error = rest.error as string;
        break;
    }
  };
  const fds = [
    new OpenFile(new File([])),
    new ConsoleStdout((b) => { pendingOut += dec.decode(b); }),
    new ConsoleStdout(() => {}),
    new ConsoleStdout((b) => {
      buf += dec.decode(b);
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        onLine(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
      }
    }),
  ];
  const wasi = new WASI(['solution'], [], fds, { debug: false });
  let failure: unknown = null;
  try {
    const mod = await WebAssembly.compile(wasm as BufferSource);
    const inst = await WebAssembly.instantiate(mod, { wasi_snapshot_preview1: wasi.wasiImport });
    wasi.start(inst as unknown as { exports: { memory: WebAssembly.Memory; _start: () => unknown } });
  } catch (e) {
    if (!(e instanceof WASIProcExit)) failure = e;
  }
  if (buf) onLine(buf);
  if (pendingOut) {
    const last = trace.steps.at(-1);
    if (last) last.stdout = (last.stdout ?? '') + pendingOut;
  }
  if (!ended) {
    trace.status = 'exception';
    const last = trace.steps.at(-1);
    const where = last ? `\n  around line ${last.line}, in ${last.func}` : '';
    trace.error = `Traceback (your code):${where}\n${failure ? trapMessage(failure) : 'The program stopped without finishing.'}`;
    // Line counts aren't written when the program dies; rebuild them from the recorded steps.
    for (const s of trace.steps) if (s.event === 'line') trace.lineCounts[s.line] = (trace.lineCounts[s.line] ?? 0) + 1;
    trace.totalLineEvents = trace.steps.filter((s) => s.event === 'line').length;
    const op = ops.at(-1);
    if (op && op.lastStep === null) op.error = trapMessage(failure);
  }
  if (job.design) {
    heap['ops.result'] = { t: 'list', items: ops.map((o) => o.result) };
    trace.result = { ref: 'ops.result' };
    trace.ops = ops;
  }
  trace.resultHeap = heap;
  return JSON.stringify(trace);
}
