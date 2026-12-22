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

export interface Trace {
  version: 2; // v2: added "deque" heap objects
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
}

export function isRef(v: Value): v is RefValue {
  return 'ref' in v;
}
