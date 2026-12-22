// Shows the latest Run/Submit verdict from LeetCode and lets you trace any judged case.
import type { JudgeResult } from '../leetcode/judge';
import { clip } from './viz/svg';

interface Props {
  result: JudgeResult;
  onTraceCase: (i: number) => void;
  onDismiss: () => void;
  autoTrace: boolean;
  setAutoTrace: (on: boolean) => void;
}

export function JudgeBanner({ result, onTraceCase, onDismiss, autoTrace, setAutoTrace }: Props) {
  const where = result.source === 'run' ? 'Run' : 'Submit';
  const failing = result.failingIndex !== null ? result.cases[result.failingIndex] : undefined;
  return (
    <div className={`judge ${result.ok ? 'judge-ok' : 'judge-bad'}`} role="status">
      <div className="row">
        <strong>{result.verdict}</strong>
        <span className="muted">on {where}</span>
        <button className="judge-x" onClick={onDismiss} aria-label="Dismiss">×</button>
      </div>
      {result.source === 'run' && result.cases.length > 1 && (
        <div className="chips">
          {result.cases.map((c, i) => (
            <button
              key={i}
              className={`case-chip ${c.passed === true ? 'pass' : c.passed === false ? 'fail' : ''}${i === result.failingIndex ? ' current' : ''}`}
              onClick={() => onTraceCase(i)}
              title={`Trace case ${i + 1}`}
            >
              {c.passed === true ? '✓' : c.passed === false ? '✗' : '·'} Case {i + 1}
            </button>
          ))}
        </div>
      )}
      {failing && (
        <div className="io">
          <div>
            Input: <code>{clip(failing.input.replace(/\n/g, ' · '), 160)}</code>
          </div>
          {result.output !== undefined && (
            <div>
              Your output: <code>{clip(result.output, 160)}</code>
            </div>
          )}
          {result.expected !== undefined && (
            <div>
              Expected: <code>{clip(result.expected, 160)}</code>
            </div>
          )}
        </div>
      )}
      {result.error && <pre className="error">{result.error}</pre>}
      {result.note && <div className="muted">{result.note}</div>}
      <div className="row">
        {result.traceable && result.failingIndex !== null && (
          <button className="primary" onClick={() => onTraceCase(result.failingIndex!)}>Trace this input</button>
        )}
        <label className="muted">
          <input type="checkbox" checked={autoTrace} onChange={(e) => setAutoTrace(e.target.checked)} /> Auto-trace failures
        </label>
      </div>
    </div>
  );
}
