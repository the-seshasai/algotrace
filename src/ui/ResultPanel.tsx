import { firstWrongOp, type OpView } from '../analysis/ops';
import type { Trace } from '../shared/trace';
import { sameOutput, toLeetCode } from './format';

interface Props {
  trace: Trace;
  expected?: string;
  expectedSource?: 'leetcode' | 'reference' | 'example' | null;
  ms: number | null;
  /** Design problems: per-op views, and a way to jump to an op's first step. */
  ops?: OpView[];
  onJumpStep?: (step: number) => void;
}

const STATUS_TEXT: Record<Trace['status'], string> = {
  ok: 'Finished',
  exception: 'Raised an exception',
  step_limit: 'Stopped: step budget used up (possible infinite loop or very slow code)',
  killed: 'Stopped (killed)',
};

export function ResultPanel({ trace, expected, expectedSource, ms, ops, onJumpStep }: Props) {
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
      {ops && ops.length > 0 && <OpsSummary ops={ops} onJumpStep={onJumpStep} />}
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
                {expectedSource === 'leetcode'
                  ? ' (from LeetCode)'
                  : expectedSource === 'reference'
                    ? ' (from your reference solution)'
                    : " (from the problem's example; order may not matter)"}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function OpsSummary({ ops, onJumpStep }: { ops: OpView[]; onJumpStep?: (step: number) => void }) {
  const compared = ops.filter((o) => o.ok !== null);
  const matched = compared.filter((o) => o.ok).length;
  const wrong = firstWrongOp(ops);
  return (
    <div className="ops-summary">
      {compared.length > 0 && (
        <div>
          <strong>{matched} of {compared.length}</strong> operations match
          {ops.length > compared.length && <span className="muted"> ({ops.length} ran)</span>}
        </div>
      )}
      {wrong && (
        <div className="bad">
          First wrong: <strong>#{wrong.index + 1} {wrong.label}</strong>
          {wrong.error ? (
            <> raised {wrong.error}</>
          ) : (
            <>
              {' '}expected <code>{wrong.expected}</code>, got <code>{wrong.output}</code>
            </>
          )}
          {onJumpStep && wrong.firstStep !== null && (
            <>
              {' '}
              <button className="link" onClick={() => onJumpStep(wrong.firstStep!)}>
                Go to op #{wrong.index + 1}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
