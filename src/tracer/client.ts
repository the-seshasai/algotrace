// TracerClient: owns the worker, applies a wall-clock timeout, and hard-kills with
// worker.terminate() if the code never yields (e.g. an infinite loop inside a C call).
import type { DesignCall } from '../input/design';
import type { ArgSpec } from '../input/parse';
import type { Trace } from '../shared/trace';
import {
  DEFAULT_COUNT_BUDGET,
  DEFAULT_RECORD_BUDGET,
  type CheckOutcome,
  type InvariantResult,
  type TraceJob,
  type WorkerIn,
  type WorkerOut,
} from './protocol';

export interface RunOptions {
  code: string;
  methodName: string;
  args: ArgSpec[];
  design?: DesignCall;
  /** JavaScript tracer only: the code is TypeScript. */
  typescript?: boolean;
  /** Which tracer runs it, when going through a TracerPool (default python). */
  language?: TracerLanguage;
  /** Native tracer only: the code is C, not C++. */
  c?: boolean;
  recordBudget?: number;
  countBudget?: number;
  timeoutMs?: number;
}

export type RunOutcome =
  | { ok: true; trace: Trace; ms: number }
  | { ok: false; error: string; killed?: boolean };

export const DEFAULT_TIMEOUT_MS = 45_000;

/** Which tracer a client drives. */
export type TracerLanguage = 'python' | 'javascript' | 'cpp';
const LANG_LABEL: Record<TracerLanguage, string> = { python: 'Python', javascript: 'JavaScript', cpp: 'C/C++' };

export class TracerClient {
  constructor(readonly language: TracerLanguage = 'python') {}

  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, (o: RunOutcome) => void>();
  private readyListeners: ((ok: boolean, info: string) => void)[] = [];
  private checks = new Map<number, (o: CheckOutcome) => void>();

  /** Evaluate invariants against this worker's last trace (see checker.py). */
  checkInvariants(exprs: string[]): Promise<CheckOutcome> {
    if (!this.worker) return Promise.resolve({ ok: false, error: 'No trace in memory (the tracer was restarted). Trace again.' });
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.checks.set(id, resolve);
      this.worker!.postMessage({ type: 'check', id, exprs } satisfies WorkerIn);
    });
  }

  onReady(fn: (ok: boolean, info: string) => void): void {
    this.readyListeners.push(fn);
  }

  /** Start loading Pyodide early so the first Trace click is fast. */
  warmUp(): void {
    this.ensureWorker();
  }

  run(opts: RunOptions): Promise<RunOutcome> {
    const worker = this.ensureWorker();
    const job: TraceJob = {
      id: this.nextId++,
      code: opts.code,
      methodName: opts.methodName,
      args: opts.args,
      ...(opts.design ? { design: opts.design } : {}),
      ...(opts.typescript ? { typescript: true } : {}),
      ...(opts.c ? { c: true } : {}),
      recordBudget: opts.recordBudget ?? DEFAULT_RECORD_BUDGET,
      countBudget: opts.countBudget ?? DEFAULT_COUNT_BUDGET,
    };
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(job.id);
        this.kill();
        resolve({
          ok: false,
          killed: true,
          error: `Stopped after ${Math.round((opts.timeoutMs ?? DEFAULT_TIMEOUT_MS) / 1000)}s (wall-clock limit).`,
        });
      }, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      this.pending.set(job.id, (o) => {
        clearTimeout(timer);
        resolve(o);
      });
      worker.postMessage({ type: 'run', job } satisfies WorkerIn);
    });
  }

  /** Hard kill; a fresh worker (and Pyodide) is created on the next run. */
  kill(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const [, done] of this.pending) done({ ok: false, killed: true, error: 'Tracer was stopped.' });
    this.pending.clear();
    for (const [, done] of this.checks) done({ ok: false, error: 'Tracer was stopped.' });
    this.checks.clear();
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    // Literal URLs, so the bundler emits each worker.
    const w =
      this.language === 'javascript'
        ? new Worker(new URL('./javascript.worker.ts', import.meta.url), { type: 'module' })
        : this.language === 'cpp'
          ? new Worker(new URL('./native.worker.ts', import.meta.url), { type: 'module' })
          : new Worker(new URL('./python.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (ev: MessageEvent<WorkerOut>) => this.handle(ev.data);
    w.onerror = (ev) => {
      console.error('[AlgoTrace] worker error', ev);
      this.readyListeners.forEach((f) => f(false, ev.message || 'Worker failed to start'));
    };
    w.postMessage({ type: 'init' } satisfies WorkerIn);
    this.worker = w;
    return w;
  }

  private handle(m: WorkerOut): void {
    switch (m.type) {
      case 'ready':
        this.readyListeners.forEach((f) => f(true, `${LANG_LABEL[this.language]} ready in ${m.ms} ms`));
        return;
      case 'init_error':
        this.readyListeners.forEach((f) => f(false, `Could not load ${LANG_LABEL[this.language]}: ${m.error}`));
        return;
      case 'result': {
        const done = this.pending.get(m.id);
        this.pending.delete(m.id);
        try {
          done?.({ ok: true, trace: JSON.parse(m.traceJson) as Trace, ms: m.ms });
        } catch (e) {
          done?.({ ok: false, error: `Bad trace JSON: ${String(e)}` });
        }
        return;
      }
      case 'check_result': {
        const done = this.checks.get(m.id);
        this.checks.delete(m.id);
        const body = JSON.parse(m.json) as { error?: string; results?: InvariantResult[]; steps?: number };
        done?.(body.error ? { ok: false, error: body.error } : { ok: true, results: body.results ?? [], steps: body.steps ?? 0 });
        return;
      }
      case 'run_error': {
        const done = this.pending.get(m.id);
        this.pending.delete(m.id);
        done?.({ ok: false, error: m.error });
        return;
      }
    }
  }
}

/** One TracerClient per language, created on first use; routes each run by `opts.language`. */
export class TracerPool {
  private clients = new Map<TracerLanguage, TracerClient>();

  get(lang: TracerLanguage): TracerClient {
    let c = this.clients.get(lang);
    if (!c) {
      c = new TracerClient(lang);
      this.clients.set(lang, c);
    }
    return c;
  }

  run(opts: RunOptions): Promise<RunOutcome> {
    return this.get(opts.language ?? 'python').run(opts);
  }

  kill(): void {
    for (const c of this.clients.values()) c.kill();
  }
}
