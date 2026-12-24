// Builds what the Explain button sends: code, the failing input, outputs, and a compact
// text window of the trace around where things went wrong. Pure, so the user can
// preview exactly this text before anything is sent.
import type { Step, Trace } from '../shared/trace';
import { diffFrames } from './diff';
import { firstWrongOp, type OpView } from './ops';
import { showPlain, toPlain } from './values';

export interface ExplainInput {
  code: string;
  input: string;
  output?: string;
  expected?: string;
  expectedSource?: string; // "LeetCode", "your reference", "the problem's example"
  trace: Trace | null;
  /** Step to center the window on, with why it was chosen. */
  focus?: { step: number; reason: string };
  problemTitle?: string;
  /** Design problems: the ops that ran, with per-op verdicts. */
  ops?: OpView[];
  /** "Python", "JavaScript" or "TypeScript". */
  language?: string;
}

export const EXPLAIN_SYSTEM = [
  'You help someone debug their own LeetCode solution. They believe their idea is right',
  "but can't see where their code disagrees with it.",
  'Find the specific assumption in their code that this input breaks, point to the line',
  'number(s), and explain in a few sentences using the values from the trace.',
  "Give a hint toward the fix in one or two sentences; don't write a full corrected solution.",
  'Plain text, no headings.',
].join(' ');

const clipText = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Default focus: an exception step, else the last step. */
export function defaultFocus(trace: Trace): { step: number; reason: string } {
  const ex = trace.steps.findIndex((s) => s.event === 'exception');
  if (ex >= 0) return { step: ex, reason: 'where the exception was raised' };
  return { step: Math.max(0, trace.steps.length - 1), reason: 'the end of the run' };
}

function describeStep(s: Step, prev: Step | undefined, codeLines: string[]): string {
  const top = s.stack.at(-1);
  const src = (codeLines[s.line - 1] ?? '').trim();
  const head = `#${s.i + 1} ${s.event === 'line' ? 'line' : s.event} ${s.line}${top ? ` in ${top.func}()` : ''}: ${clipText(src, 70)}`;
  if (!top) return head;
  const prevFrame = prev?.stack.find((f) => f.frameId === top.frameId);
  const changed = prevFrame ? [...diffFrames(prevFrame, top)] : [];
  const parts = changed
    .filter((n) => n !== 'self' && n !== 'this')
    .slice(0, 6)
    .map((n) => `${n}=${clipText(showPlain(toPlain(top.locals[n]!, s.heap)), 60)}`);
  if (s.event === 'return' && s.returnValue) parts.push(`returns ${clipText(showPlain(toPlain(s.returnValue, s.heap)), 60)}`);
  if (s.exception) parts.push(`raises ${s.exception}`);
  return parts.length ? `${head}   [${parts.join(', ')}]` : head;
}

/** About `before` steps before the focus and `after` after it, as text lines. */
export function traceWindow(trace: Trace, code: string, focus: number, before = 18, after = 6): string[] {
  const lines = code.split('\n');
  const from = Math.max(0, focus - before);
  const to = Math.min(trace.steps.length - 1, focus + after);
  const out: string[] = [];
  if (from > 0) out.push(`… ${from} earlier steps …`);
  for (let i = from; i <= to; i++) {
    const s = trace.steps[i]!;
    out.push((i === focus ? '>> ' : '   ') + describeStep(s, trace.steps[i - 1], lines));
  }
  if (to < trace.steps.length - 1) out.push(`… ${trace.steps.length - 1 - to} later steps …`);
  return out;
}

export function buildExplainPrompt(x: ExplainInput): string {
  const numbered = x.code
    .split('\n')
    .map((l, i) => `${String(i + 1).padStart(3)}  ${l}`)
    .join('\n');
  const parts = [
    x.problemTitle ? `Problem: ${x.problemTitle}` : '',
    `My code${x.language ? ` (${x.language})` : ''} (line numbers on the left):\n${numbered}`,
    x.ops
      ? `Failing input (line 1 = operations, line 2 = their arguments; op 1 is the constructor):\n${x.input}`
      : `Failing input (one line per parameter):\n${x.input}`,
    x.ops ? opsBlock(x.ops) : '',
    x.output !== undefined ? `My output: ${x.output}` : '',
    x.expected !== undefined ? `Expected (${x.expectedSource ?? 'expected'}): ${x.expected}` : '',
  ];
  if (x.trace) {
    const focus = x.focus ?? opsFocus(x.ops) ?? defaultFocus(x.trace);
    parts.push(
      `Trace of my code on this input (each step is the state before the line runs; [..] = variables that changed). ` +
        `">>" marks step #${focus.step + 1}, ${focus.reason}:\n${traceWindow(x.trace, x.code, focus.step).join('\n')}`,
    );
    if (x.trace.status !== 'ok') parts.push(`Run status: ${x.trace.status}${x.trace.error ? ` — ${x.trace.error.split('\n').at(-1)}` : ''}`);
  }
  parts.push('Which assumption in my code does this input break?');
  return parts.filter(Boolean).join('\n\n');
}

/** One line per op: "#6 get(2) -> 2   expected -1  WRONG". Long sequences are cut around the first wrong op. */
function opsBlock(ops: OpView[]): string {
  const wrong = firstWrongOp(ops);
  const keep = (i: number) => ops.length <= 40 || i < 5 || (wrong !== null && Math.abs(i - wrong.index) <= 15);
  const lines: string[] = [];
  let skipped = 0;
  for (const o of ops) {
    if (!keep(o.index)) {
      skipped++;
      continue;
    }
    if (skipped) lines.push(`   … ${skipped} ops …`), (skipped = 0);
    const verdict = o.ok === false ? '  WRONG' : o.ok === true ? '  ok' : '';
    const got = o.error ? `raised ${o.error}` : `-> ${clipText(o.output, 80)}`;
    const exp = o.expected !== undefined ? `   expected ${clipText(o.expected, 80)}` : '';
    lines.push(`#${o.index + 1} ${clipText(o.label, 60)} ${got}${exp}${verdict}`);
  }
  if (skipped) lines.push(`   … ${skipped} ops …`);
  return `Operations (in order):\n${lines.join('\n')}${wrong ? `\nFirst wrong: op #${wrong.index + 1} ${wrong.label}` : ''}`;
}

/** Design problems: center the trace window on the end of the first wrong op. */
function opsFocus(ops: OpView[] | undefined): { step: number; reason: string } | undefined {
  const w = ops ? firstWrongOp(ops) : null;
  if (!w || w.lastStep === null) return undefined;
  return { step: w.lastStep, reason: `the end of op #${w.index + 1} ${w.label}, the first wrong op` };
}
