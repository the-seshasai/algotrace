// The Trace contract (see CLAUDE.md). Change only deliberately, and bump `version`.

export type PrimValue = { t: 'int' | 'float' | 'str' | 'bool' | 'none'; v: unknown };
export type RefValue = { ref: string };
export type Value = PrimValue | RefValue;

export type HeapObj =
  | { t: 'list' | 'tuple' | 'set' | 'deque'; items: Value[] } // deque: front = items[0]
  | { t: 'dict'; entries: [Value, Value][] }
  | { t: 'truncated'; size: number }
  | { t: string; fields: Record<string, Value> }; // ListNode, TreeNode, Node, user classes

export interface Frame {
  func: string;
  line: number;
  locals: Record<string, Value>;
  frameId: number;
}

export type StepEvent = 'call' | 'line' | 'return' | 'exception';

export interface Step {
  i: number;
  event: StepEvent;
  line: number;
  func: string;
  depth: number;
  stack: Frame[]; // innermost last
  heap: Record<string, HeapObj>;
  returnValue?: Value;
  exception?: string;
  stdout?: string;
}

export type TraceStatus = 'ok' | 'exception' | 'step_limit' | 'killed';
export type Language = 'python' | 'javascript' | 'java' | 'cpp';

/** One call of a design problem's sequence (op 0 is the constructor). */
export interface DesignOpRecord {
  name: string;
  args: Value[]; // objects live in Trace.resultHeap
  /** Recorded steps of this op: steps[firstStep..lastStep]. null when none were recorded (record budget used up). */
  firstStep: number | null;
  lastStep: number | null;
  result: Value; // what it returned (none for void), copied right after the call; objects in resultHeap
  error?: string; // this op raised (or was stopped); later ops did not run
}

export interface Trace {
  version: 3; // v2: added "deque" heap objects; v3: added optional `ops` (design problems)
  language: Language;
  status: TraceStatus;
  result?: Value;
  resultHeap?: Record<string, HeapObj>;
  steps: Step[];
  totalLineEvents: number;
  lineCounts: Record<number, number>;
  callCounts: Record<string, number>;
  loopStateRepeats?: { line: number; state: string; count: number }[];
  error?: string;
  /** Design problems only: the ops that ran, in order. `result` is then the list of op results. */
  ops?: DesignOpRecord[];
}

export function isRef(v: Value): v is RefValue {
  return 'ref' in v;
}
