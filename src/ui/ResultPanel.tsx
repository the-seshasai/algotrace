import { firstWrongOp, type OpView } from '../analysis/ops';
import type { Trace } from '../shared/trace';
import { sameOutput, toLeetCode } from './format';
import { clip } from './viz/svg';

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

const SHORT_STATUS: Record<Trace['status'], string> = {
  ok: 'Finished',
  exception: 'Raised an exception',
  step_limit: 'Step budget used up',
  killed: 'Stopped',
};

/** One line of chips: the verdict at a glance. Details open the full ResultPanel. */
export function ResultChips({ trace, expected, ms, ops, open, onToggle }: Props & { open: boolean; onToggle: () => void }) {
  const output = trace.result ? toLeetCode(trace.result, trace.resultHeap ?? {}) : null;
  const verdict = output !== null && expected !== undefined ? sameOutput(output, expected) : null;
  const compared = ops?.filter((o) => o.ok !== null) ?? [];
  const opsOk = compared.filter((o) => o.ok).length;
  return (
    <div className="result-chips">
      {trace.status !== 'ok' && (
        <span className="rchip bad" title={trace.error ?? STATUS_TEXT[trace.status]}>
          {SHORT_STATUS[trace.status]}
          {trace.error ? `: ${clip(trace.error.split('\n').filter(Boolean).at(-1) ?? '', 40)}` : ''}
        </span>
      )}
      {compared.length > 0 && (
        <span className={`rchip ${opsOk === compared.length ? 'ok' : 'bad'}`}>
          {opsOk} of {compared.length} ops match
        </span>
      )}
      {output !== null && !ops && (
        <span className={`rchip ${verdict === true ? 'ok' : verdict === false ? 'bad' : ''}`} title={`Output: ${output}${expected !== undefined ? `\nExpected: ${expected}` : ''}`}>
          Output <code>{clip(output, 28)}</code>
          {verdict === true ? ' · matches' : verdict === false ? ' · differs' : ''}
        </span>
      )}
      <span className="muted small">
        {ms !== null && `${ms} ms · `}
        {trace.totalLineEvents.toLocaleString()} lines
      </span>
      <button className="link" onClick={onToggle} aria-expanded={open}>{open ? 'hide details' : 'details'}</button>
    </div>
  );
}
