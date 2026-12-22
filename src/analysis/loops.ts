// Infinite-loop finding from loopStateRepeats + the code text. Pure.
import type { Trace } from '../shared/trace';

export interface LoopFinding {
  line: number; // the repeating line
  headerLine: number; // enclosing while/for line (may equal `line`)
  header: string; // its source text, trimmed
  conditionVars: { name: string; value: string }[];
  state: Record<string, string>;
  count: number;
}

const KEYWORDS = new Set(['while', 'for', 'in', 'not', 'and', 'or', 'is', 'None', 'True', 'False', 'len', 'range', 'self', 'enumerate', 'zip', 'reversed', 'abs', 'min', 'max', 'sum']);

const indentOf = (s: string) => s.length - s.trimStart().length;

/** Nearest enclosing `while`/`for` header for a 1-based line (the line itself if it is one). */
export function loopHeader(code: string, line: number): number | null {
  const lines = code.split('\n');
  const self = lines[line - 1];
  if (self === undefined) return null;
  if (/^\s*(while|for)\b/.test(self)) return line;
  let indent = indentOf(self);
  for (let i = line - 2; i >= 0; i--) {
    const s = lines[i]!;
    if (!s.trim() || s.trim().startsWith('#')) continue;
    const ind = indentOf(s);
    if (ind < indent) {
      if (/^\s*(while|for)\b/.test(s)) return i + 1;
      if (/^\s*(def|class)\b/.test(s)) return null;
      indent = ind;
    }
  }
  return null;
}

/** "self=Solution#7f;n=10;l=0" -> {self: "Solution#7f", n: "10", l: "0"} */
export function parseState(state: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of state.split(';')) {
    const at = part.indexOf('=');
    if (at > 0) out[part.slice(0, at)] = part.slice(at + 1);
  }
  return out;
}

export function infiniteLoop(trace: Pick<Trace, 'loopStateRepeats'>, code: string): LoopFinding | null {
  const top = trace.loopStateRepeats?.[0];
  if (!top) return null;
  const headerLine = loopHeader(code, top.line) ?? top.line;
  const header = (code.split('\n')[headerLine - 1] ?? '').trim();
  const state = parseState(top.state);
  const cond = header.replace(/^(while|for)\b/, '').replace(/:\s*$/, '');
  const idents = [...new Set(cond.match(/[A-Za-z_]\w*/g) ?? [])].filter((w) => !KEYWORDS.has(w));
  const conditionVars = idents.filter((n) => n in state).map((name) => ({ name, value: state[name]! }));
  return { line: top.line, headerLine, header, conditionVars, state, count: top.count };
}
