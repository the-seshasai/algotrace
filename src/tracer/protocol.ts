import type { ArgSpec } from '../input/parse';

export interface TraceJob {
  id: number;
  code: string;
  methodName: string;
  args: ArgSpec[];
  recordBudget: number;
  countBudget: number;
}

export type WorkerIn = { type: 'init' } | { type: 'run'; job: TraceJob };

export type WorkerOut =
  | { type: 'ready'; ms: number }
  | { type: 'init_error'; error: string }
  | { type: 'result'; id: number; traceJson: string; ms: number }
  | { type: 'run_error'; id: number; error: string };

export const DEFAULT_RECORD_BUDGET = 50_000;
export const DEFAULT_COUNT_BUDGET = 5_000_000;
