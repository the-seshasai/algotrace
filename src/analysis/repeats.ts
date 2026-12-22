// Repeated subproblems from callCounts (func + args -> count). Pure.
import type { Trace } from '../shared/trace';

export interface RepeatFinding {
  totalCalls: number;
  distinctCalls: number;
  redundantShare: number; // share of calls that repeated an earlier (func, args)
  top: { call: string; count: number }[];
}

/** "dfs(TreeNode#7f3a)" -> "dfs(TreeNode)" for display; identity stays in the key itself. */
export function prettyCall(key: string): string {
  return key.replace(/(\w+)#[0-9a-f]+(\(len=\d+\))?/g, (_, t: string, len?: string) => (len ? `${t}${len}` : t));
}

export function repeatedSubproblems(trace: Pick<Trace, 'callCounts'>, top = 3): RepeatFinding | null {
  const entries = Object.entries(trace.callCounts);
  const totalCalls = entries.reduce((a, [, c]) => a + c, 0);
  const distinctCalls = entries.length;
  if (totalCalls < 3) return null;
  const repeated = entries.filter(([, c]) => c > 1).sort((a, b) => b[1] - a[1]);
  if (repeated.length === 0) return null;
  return {
    totalCalls,
    distinctCalls,
    redundantShare: (totalCalls - distinctCalls) / totalCalls,
    top: repeated.slice(0, top).map(([call, count]) => ({ call: prettyCall(call), count })),
  };
}
