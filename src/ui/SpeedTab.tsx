// "Why is this slow?" — findings, hot lines, and the complexity probe.
import type { Language } from '../shared/trace';
import { estimateComplexity, limitsFor, type ComplexityEstimate, type ProbePoint } from '../analysis/complexity';
import { hotLines } from '../analysis/hotLines';
import { fmtCount, speedFindings } from '../analysis/speedSummary';
import type { Trace } from '../shared/trace';
import type { ProbeState } from './useController';
import { clip } from './viz/svg';
import { CodeView } from './CodeView';

interface Props {
  trace: Trace | null;
  code: string;
  probe: ProbeState;
  onStartProbe: () => void;
  onCancelProbe: () => void;
  onJumpToLine: (line: number) => void;
  /** Line -> heat level 1..5, drawn over the code. */
  heat?: Map<number, number>;
}

const STOPPED: Record<string, string> = {
  capped: 'Stopped growing n once a run hit the per-run budget.',
  time: 'Stopped after the time limit for the estimate.',
  cancelled: 'Cancelled.',
  no_plan: "Couldn't tell which input to grow for this problem.",
  invalid_inputs: "The generated inputs don't fit this problem's rules (your code raised errors on them).",
};

function Chart({ points, est, lang }: { points: ProbePoint[]; est: ComplexityEstimate | null; lang: Language | undefined }) {
  if (points.length < 2) return null;
  const LIMITS = limitsFor(lang);
  const W = 520, H = 200, P = 28;
  const maxX = Math.max(est?.maxN ?? 0, ...points.map((p) => p.n));
  const maxY = Math.max(est?.projectedAtMax && Number.isFinite(est.projectedAtMax) ? est.projectedAtMax : 0, LIMITS.risky, ...points.map((p) => p.events));
  const minX = Math.min(...points.map((p) => p.n));
  const minY = Math.max(1, Math.min(...points.map((p) => p.events)));
  const lx = (n: number) => P + ((Math.log(n) - Math.log(minX)) / Math.max(1e-9, Math.log(maxX) - Math.log(minX))) * (W - P - 8);
  const ly = (e: number) => H - P - ((Math.log(Math.max(e, 1)) - Math.log(minY)) / Math.max(1e-9, Math.log(maxY) - Math.log(minY))) * (H - P - 8);
  const last = points.filter((p) => !p.capped).at(-1);
  return (
    <svg className="speed-chart" viewBox={`0 0 ${W} ${H}`} width="100%" style={{ maxWidth: W * 1.4 }} role="img" aria-label="Line runs by input size (log-log)">
      {[LIMITS.ok, LIMITS.risky].map((y, i) => (
        <g key={y}>
          <line x1={P} x2={W - 8} y1={ly(y)} y2={ly(y)} className={i ? 'lim-bad' : 'lim-warn'} />
          <text x={P + 2} y={ly(y) + 11} className="axis">{fmtCount(y)} line runs</text>
        </g>
      ))}
      <polyline className="probe-line" points={points.map((p) => `${lx(p.n)},${ly(p.events)}`).join(' ')} />
      {est && last && est.maxN > last.n && est.projectedAtMax && Number.isFinite(est.projectedAtMax) && (
        <line className="probe-proj" x1={lx(last.n)} y1={ly(last.events)} x2={lx(est.maxN)} y2={ly(est.projectedAtMax)} />
      )}
      {points.map((p) => (
        <circle key={p.n} cx={lx(p.n)} cy={ly(p.events)} r={3.5} className={p.capped ? 'pt capped' : 'pt'}>
          <title>{`n = ${p.n}: ${fmtCount(p.events)} line runs${p.capped ? ' (hit budget)' : ''}`}</title>
        </circle>
      ))}
      <text x={P} y={H - 8} className="axis">n = {fmtCount(minX)}</text>
      <text x={W - 8} y={H - 8} textAnchor="end" className="axis">{fmtCount(maxX)}</text>
    </svg>
  );
}

export function SpeedTab({ trace, code, probe, onStartProbe, onCancelProbe, onJumpToLine, heat }: Props) {
  const done = probe.kind === 'done' ? probe : null;
  const running = probe.kind === 'running' ? probe : null;
  const points = done?.result.points ?? running?.progress.points ?? [];
  const plan = done?.result.plan ?? null;
  const est = done && plan ? estimateComplexity(done.result.points, plan.maxN, trace?.language) : null;
  const findings = speedFindings(trace, code, est, plan ? plan.unit : 'n');
  const lines = code.split('\n');
  // Only meaningful when the trace did real work (a tiny failing input isn't "hot").
  const hot = trace && trace.totalLineEvents >= 1000 ? hotLines(trace, 5) : [];

  return (
    <div className="speed">
      {findings.length > 0 ? (
        <ul className="findings">
          {findings.map((f, i) => (
            <li key={i} className={`finding sev-${f.severity}`}>
              <strong>{f.title}</strong>
              <div>{f.detail}</div>
              {f.line && (
                <button className="link" onClick={() => onJumpToLine(f.line!)}>Go to line {f.line}</button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div className="muted">No speed problems found in this trace. Run the complexity estimate to check larger inputs.</div>
      )}

      <h2>Complexity estimate</h2>
      <div className="row">
        {running ? (
          <>
            <span className="muted">
              Measuring{running.progress.current ? ` n = ${fmtCount(running.progress.current)}` : ''}… ({points.length} sizes done)
            </span>
            <button onClick={onCancelProbe}>Cancel</button>
          </>
        ) : (
          <button onClick={onStartProbe}>{done ? 'Run again' : 'Estimate complexity'}</button>
        )}
      </div>
      <Chart points={points} est={est} lang={trace?.language} />
      {done && (
        <div className="muted small">
          {plan
            ? `Grew ${plan.unit}${plan.fromConstraints ? ` up to the constraint limit ${fmtCount(plan.maxN)}` : ` (no size limit found in the constraints; assumed ${fmtCount(plan.maxN)})`}, trying random, sorted, reversed and all-equal inputs and keeping the slowest. `
            : ''}
          Counts only lines of your code; built-ins like sort() count as one line. {STOPPED[done.result.stopped] ?? ''}
          {done.result.errors.length > 0 && done.result.stopped === 'invalid_inputs' && (
            <pre className="error">{clip(done.result.errors[0] ?? '', 300)}</pre>
          )}
        </div>
      )}
      {probe.kind === 'error' && <div className="banner bad">{probe.message}</div>}

      {hot.length > 0 && (
        <>
          <h2>Hottest lines</h2>
          <table className="hot">
            <tbody>
              {hot.map((h) => (
                <tr key={h.line} onClick={() => onJumpToLine(h.line)} title="Jump to the first time this line runs">
                  <td className="ln">{h.line}</td>
                  <td className="hot-bar"><span style={{ width: `${Math.max(2, h.share * 100)}%` }} /></td>
                  <td className="num">{fmtCount(h.count)}</td>
                  <td className="src"><code>{clip((lines[h.line - 1] ?? '').trim(), 70)}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {heat && heat.size > 0 && code && (
        <>
          <h2>Heat map <span className="muted">(darker = runs more; click a line to jump to it)</span></h2>
          <CodeView code={code} line={null} heat={heat} onLineClick={onJumpToLine} className="tall" />
        </>
      )}
    </div>
  );
}
