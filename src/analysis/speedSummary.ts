// Plain-English findings for "why is this slow?". Pure.
import type { Trace } from '../shared/trace';
import type { ComplexityEstimate } from './complexity';
import { hotLines } from './hotLines';
import { infiniteLoop } from './loops';
import { repeatedSubproblems } from './repeats';

export interface Finding {
  severity: 'high' | 'medium' | 'info';
  kind: 'loop' | 'complexity' | 'repeats' | 'hot' | 'budget';
  title: string;
  detail: string;
  line?: number;
}

export function fmtCount(x: number): string {
  if (!Number.isFinite(x)) return 'unbounded';
  if (x < 10_000) return Math.round(x).toLocaleString('en-US');
  const exp = Math.floor(Math.log10(x));
  const mant = x / 10 ** exp;
  return `${mant >= 9.95 ? 10 : mant.toFixed(1).replace(/\.0$/, '')}×10^${exp}`;
}

export function speedFindings(
  trace: (Pick<Trace, 'loopStateRepeats' | 'lineCounts' | 'callCounts' | 'status' | 'totalLineEvents'> & { language?: Trace['language'] }) | null, code: string, complexity: ComplexityEstimate | null, unit = 'n'): Finding[] {
  const out: Finding[] = [];
  if (trace) {
    const loop = infiniteLoop(trace, code);
    if (loop) {
      const vars = loop.conditionVars.length
        ? loop.conditionVars.map((v) => `${v.name} = ${v.value}`).join(', ')
        : Object.entries(loop.state).filter(([k]) => k !== 'self' && k !== 'this').slice(0, 4).map(([k, v]) => `${k} = ${v}`).join(', ');
      const names = loop.conditionVars.map((v) => v.name);
      const runs = trace.lineCounts[loop.line] ?? loop.count;
      out.push({
        severity: 'high',
        kind: 'loop',
        line: loop.headerLine,
        title: `Likely infinite loop at line ${loop.headerLine}: \`${loop.header}\``,
        detail:
          `Line ${loop.line} ran ${fmtCount(runs)} times, coming back with exactly the same values (${vars}) ` +
          `${fmtCount(loop.count)}${loop.count >= 1000 ? '+' : ''} times. ` +
          (names.length
            ? `Nothing in the loop changes ${names.join(' or ')}, so the condition never becomes false.`
            : 'Nothing the loop depends on changes between iterations.'),
      });
    }
    const rep = repeatedSubproblems(trace);
    if (rep && rep.redundantShare >= 0.3 && (rep.top[0]?.count ?? 0) >= 3) {
      out.push({
        severity: rep.redundantShare >= 0.6 ? 'high' : 'medium',
        kind: 'repeats',
        title: `Repeated subproblems: ${rep.top[0]!.call} ran ${fmtCount(rep.top[0]!.count)} times`,
        detail:
          `${Math.round(rep.redundantShare * 100)}% of ${fmtCount(rep.totalCalls)} calls repeat an earlier call with the same arguments` +
          ` (${rep.top.map((t) => `${t.call} ×${fmtCount(t.count)}`).join(', ')}). Cache results (e.g. @cache) so each one is computed once.`,
      });
    }
    if (trace.status === 'step_limit' && !loop) {
      out.push({
        severity: 'medium',
        kind: 'budget',
        title: `Didn't finish within ${fmtCount(trace.totalLineEvents)} line runs`,
        detail: 'No exact repeat of the same state was seen, so it is more likely slow than stuck. Check the complexity estimate.',
      });
    }
  }
  // An infinite loop makes every probe run hit the budget; that says nothing about complexity.
  const loopFound = out.some((f) => f.kind === 'loop');
  if (complexity && !(loopFound && complexity.usedPoints < 2)) {
    const at = complexity.projectedAtMax;
    const where = `at ${unit} = ${fmtCount(complexity.maxN)}`;
    const verdictText = {
      ok: 'which should be fast enough',
      risky: `which is borderline for LeetCode in ${{ javascript: 'JavaScript', cpp: 'C++', java: 'Java', python: 'Python' }[trace?.language ?? 'python']}`,
      too_slow: 'which is too slow for LeetCode',
      unknown: '',
    }[complexity.verdict];
    out.push({
      severity: complexity.verdict === 'too_slow' ? 'high' : complexity.verdict === 'risky' ? 'medium' : 'info',
      kind: 'complexity',
      title: `Grows like ${complexity.label} (estimate)`,
      detail: `${where} that's about ${fmtCount(at ?? NaN)} line runs, ${verdictText}.` +
        (complexity.verdict === 'too_slow' ? ' A lower complexity is needed, not small tweaks.' : ''),
    });
  }
  if (trace) {
    const hot = hotLines(trace, 1)[0];
    if (hot && trace.totalLineEvents >= 1000) {
      out.push({
        severity: 'info',
        kind: 'hot',
        line: hot.line,
        title: `Hottest line: ${hot.line} (${Math.round(hot.share * 100)}% of all line runs)`,
        detail: `It ran ${fmtCount(hot.count)} times.`,
      });
    }
  }
  const order = { high: 0, medium: 1, info: 2 };
  return out.sort((a, b) => order[a.severity] - order[b.severity]);
}
