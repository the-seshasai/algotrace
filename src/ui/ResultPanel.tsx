import type { Trace } from '../shared/trace';
import { sameOutput, toLeetCode } from './format';

interface Props {
  trace: Trace;
  expected?: string;
  expectedSource?: 'leetcode' | 'example' | null;
  ms: number | null;
}

const STATUS_TEXT: Record<Trace['status'], string> = {
  ok: 'Finished',
  exception: 'Raised an exception',
  step_limit: 'Stopped: step budget used up (possible infinite loop or very slow code)',
  killed: 'Stopped (killed)',
};

export function ResultPanel({ trace, expected, expectedSource, ms }: Props) {
  const output = trace.result ? toLeetCode(trace.result, trace.resultHeap ?? {}) : null;
  const verdict = output !== null && expected !== undefined ? sameOutput(output, expected) : null;
  const recordedAll = trace.steps.length >= trace.totalLineEvents;
  return (
    <div className={`result status-${trace.status}`}>
      <div>
        <strong>{STATUS_TEXT[trace.status]}</strong>
        {ms !== null && <span className="muted"> · {ms} ms</span>}
        <span className="muted">
          {' '}· {trace.totalLineEvents.toLocaleString()} lines run
          {!recordedAll && `, first ${trace.steps.length.toLocaleString()} steps recorded`}
        </span>
      </div>
      {trace.error && <pre className="error">{trace.error}</pre>}
      {output !== null && (
        <div className="io">
          <div>
            Output: <code>{output}</code>
          </div>
          {expected !== undefined && (
            <div>
              Expected: <code>{expected}</code>{' '}
              {verdict ? <span className="ok">✓ matches</span> : <span className="bad">✗ differs</span>}
              <span className="muted">
                {expectedSource === 'leetcode' ? ' (from LeetCode)' : " (from the problem's example; order may not matter)"}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
