// Wrong-answer tools: compare with a reference, shrink the failing input,
// expectation markers, and invariants.
import { useState, type ReactNode } from 'react';
import { showPlain } from '../analysis/values';
import type { EdgeRun } from '../tracer/shrinker';
import type { Outcome } from '../tracer/shrinker';
import type { useCheckTools } from './useCheckTools';
import { clip } from './viz/svg';

type Tools = ReturnType<typeof useCheckTools>;

/** A tool's section; folds so the tab isn't one long scroll. */
function Section({ title, defaultOpen, children }: { title: string; defaultOpen: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={`sect${open ? ' open' : ''}`}>
      <button className="sect-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="caret" aria-hidden="true">{open ? '▾' : '▸'}</span>
        {title}
      </button>
      {open && <div className="sect-body">{children}</div>}
    </section>
  );
}

function OutcomeView({ o }: { o: Outcome }) {
  switch (o.kind) {
    case 'differs':
      return (
        <div className="io">
          <div className="bad">✗ Differs from your reference</div>
          <div>Yours: <code>{clip(showPlain(o.user), 200)}</code></div>
          <div>Reference: <code>{clip(showPlain(o.ref), 200)}</code></div>
        </div>
      );
    case 'crash':
      return (
        <div className="io">
          <div className="bad">✗ Your code raised: <code>{o.error}</code></div>
          <div>Reference: <code>{clip(showPlain(o.ref), 200)}</code></div>
        </div>
      );
    case 'same':
      return <div className="ok">✓ Same as your reference: <code>{clip(showPlain(o.user), 200)}</code></div>;
    case 'invalid':
      return <div className="muted">Can't compare: {o.why}</div>;
  }
}

function edgeTag(r: EdgeRun): { tag: string; cls: string; text: string } {
  const o = r.outcome;
  if (o.kind === 'same') return { tag: '✓', cls: 'ok', text: 'same as reference' };
  if (o.kind === 'differs') return { tag: '✗', cls: 'bad', text: `yours ${clip(showPlain(o.user), 40)} · reference ${clip(showPlain(o.ref), 40)}` };
  if (o.kind === 'crash') return { tag: '💥', cls: 'bad', text: clip(o.error, 80) };
  if (o.cause === 'slow') return { tag: '⏱', cls: 'bad', text: "your code didn't finish within the budget" };
  if (o.cause === 'reference_slow') return { tag: '⏭', cls: 'muted', text: 'skipped: your reference was too slow on it (fine for brute force)' };
  return { tag: '⏭', cls: 'muted', text: o.cause === 'reference' ? 'skipped: your reference raised on it (probably breaks a problem rule)' : `skipped: ${o.why}` };
}

function EdgeSection({ t }: { t: Tools }) {
  const e = t.edge;
  const runs = e.kind === 'done' ? e.runs : e.kind === 'running' ? e.done : [];
  const failing = runs.filter((r) => r.outcome.kind === 'differs' || r.outcome.kind === 'crash' || (r.outcome.kind === 'invalid' && r.outcome.cause === 'slow'));
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? runs : failing;
  return (
    <Section title="Edge cases" defaultOpen={true}>
      <div className="row">
        {e.kind === 'running' ? (
          <>
            <span className="muted">Running {e.done.length} / {e.total}…</span>
            <button onClick={t.cancelShrink}>Cancel</button>
          </>
        ) : (
          <button onClick={() => void t.runEdge()}>Run edge cases</button>
        )}
        <span className="muted small">empty, single, duplicates, sorted, negatives, min/max, skewed trees, disconnected graphs… against your reference</span>
      </div>
      {e.kind === 'error' && <div className="banner bad">{e.message}</div>}
      {runs.length > 0 && (
        <>
          <div className={failing.length ? 'bad' : 'ok'}>
            {failing.length ? `${failing.length} of ${runs.length} cases fail` : `All ${runs.filter((r) => r.outcome.kind === 'same').length} runnable cases match your reference`}
            {runs.some((r) => r.outcome.kind === 'invalid' && r.outcome.cause !== 'slow') &&
              ` · ${runs.filter((r) => r.outcome.kind === 'invalid' && r.outcome.cause !== 'slow').length} skipped`}
            {' · '}
            <button className="link" onClick={() => setShowAll(!showAll)}>{showAll ? 'show failures only' : 'show all'}</button>
          </div>
          <ul className="edge-results">
            {shown.map((r) => {
              const tag = edgeTag(r);
              return (
                <li key={r.name}>
                  <span className="tag">{tag.tag}</span>
                  <button className="link" onClick={() => t.loadInput(r.testcase, r.outcome)} title={r.testcase}>{r.name}</button>
                  <span className={tag.cls}>{tag.text}</span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Section>
  );
}

function ExplainSection({ t }: { t: Tools }) {
  const [preview, setPreview] = useState(false);
  const s = t.explainState;
  if (!t.settings.enabled) {
    return (
      <Section title="Explain (Claude)" defaultOpen={true}>
        <div className="muted small">
          Optional: ask Claude which assumption in your code this input breaks. Off until you add your own API key.{' '}
          <button className="link" onClick={() => void chrome.runtime.openOptionsPage()}>Set up Explain</button>
        </div>
      </Section>
    );
  }
  const prompt = preview ? t.explainPrompt() : null;
  return (
    <Section title="Explain (Claude)" defaultOpen={true}>
      <div className="row">
        {s.kind === 'running' ? (
          <button onClick={t.cancelExplain}>Stop</button>
        ) : (
          <button className="primary" onClick={() => void t.runExplain()}>Explain this failure</button>
        )}
        <button className="link" onClick={() => setPreview(!preview)}>{preview ? 'hide what will be sent' : 'show what will be sent'}</button>
        <button className="link" onClick={() => void chrome.runtime.openOptionsPage()}>settings</button>
      </div>
      <div className="muted small">
        Sends your code, the traced input, the outputs and a short window of the trace to the Claude API ({t.settings.model}) with your key.
        Uses markers / invariants above to pick where to look, if you set any.
      </div>
      {prompt && <pre className="preview">{prompt}</pre>}
      {(s.kind === 'running' || s.kind === 'done') && (
        <div className="explain-out" aria-live="polite">
          {s.text || <span className="muted">Thinking…</span>}
          {s.kind === 'done' && <div className="muted small">— {s.model}</div>}
        </div>
      )}
      {s.kind === 'error' && <div className="banner bad">{s.message}</div>}
    </Section>
  );
}

const STOP: Record<string, string> = {
  minimal: 'No smaller input still fails.',
  runs: 'Stopped at the run limit; it may shrink further if you run it again.',
  time: 'Stopped at the time limit; it may shrink further if you run it again.',
  cancelled: 'Cancelled.',
  not_failing: "The current input doesn't fail against your reference, so there's nothing to shrink.",
};

interface Props {
  t: Tools;
  onJumpToStep: (i: number) => void;
}

export function CheckTab({ t, onJumpToStep }: Props) {
  const shrinkDone = t.shrink.kind === 'done' ? t.shrink.result : null;
  return (
    <div className="check">
      <Section title="Reference solution" defaultOpen={true}>
        <textarea
          className="ref"
          value={t.reference}
          onChange={(e) => t.setReference(e.target.value)}
          rows={Math.min(12, Math.max(4, t.reference.split('\n').length))}
          placeholder={'Paste a brute-force solution with the same method, in Python, JavaScript or TypeScript:\n\nclass Solution:\n    def twoSum(self, nums, target):\n        ...\n\nvar twoSum = function(nums, target) { ... };'}
          spellCheck={false}
          aria-label="Reference solution"
        />
        <div className="row">
          <button onClick={() => void t.runCompare()} disabled={t.compare.kind === 'running'}>Compare on current input</button>
          {t.shrink.kind === 'running' ? (
            <button onClick={t.cancelShrink}>Cancel shrinking</button>
          ) : (
            <button className="primary" onClick={() => void t.runShrink()}>Shrink failing input</button>
          )}
          <label className="muted">
            <input type="checkbox" checked={t.unordered} onChange={(e) => t.setUnordered(e.target.checked)} /> Order doesn't matter
          </label>
        </div>
        {t.compare.kind === 'done' && <OutcomeView o={t.compare.outcome} />}
        {t.compare.kind === 'error' && <div className="banner bad">{t.compare.message}</div>}
        {t.shrink.kind === 'running' && (
          <div className="muted">
            Shrinking… {t.shrink.progress ? `${t.shrink.progress.runs} tries, ${t.shrink.progress.accepted} smaller inputs found, size ${t.shrink.progress.size}` : 'starting'}
          </div>
        )}
        {t.shrink.kind === 'error' && <div className="banner bad">{t.shrink.message}</div>}
        {shrinkDone && (
          <div className="shrunk">
            {shrinkDone.stopped !== 'not_failing' && (
              <>
                <div>
                  <strong>Smallest failing input</strong>
                  <span className="muted"> ({shrinkDone.accepted} steps, {shrinkDone.runs} tries)</span>
                </div>
                <pre className="tc">{shrinkDone.best}</pre>
                <OutcomeView o={shrinkDone.bestOutcome} />
                <div className="row">
                  <button className="primary" onClick={() => t.loadInput(shrinkDone.best, shrinkDone.bestOutcome)}>Trace this input</button>
                  <button onClick={() => void t.copyInput(shrinkDone.best)} title="Copy, then paste into LeetCode's Testcase → Source and click Run">
                    Copy for LeetCode
                  </button>
                </div>
              </>
            )}
            <div className="muted small">{STOP[shrinkDone.stopped]} Differences are against your reference, so check it's right.</div>
          </div>
        )}
        {t.notice && (
          <div className="banner" onClick={t.clearNotice}>
            {t.notice}
          </div>
        )}
      </Section>

      <EdgeSection t={t} />

      <Section title="Expectation markers" defaultOpen={t.markers.length > 0}>
        {t.markers.length === 0 ? (
          <div className="muted small">On the Variables tab, click 🎯 next to a variable and type the value you expected at that step.</div>
        ) : (
          <ul className="markers">
            {t.markers.map((m) => (
              <li key={m.id}>
                <button className="link" onClick={() => onJumpToStep(m.step)}>step {m.step + 1}</button>{' '}
                <code>{m.name}</code> in {m.func}() should be <code>{m.expected}</code>
                <button className="judge-x" onClick={() => t.removeMarker(m.id)} aria-label="Remove marker">×</button>
              </li>
            ))}
          </ul>
        )}
        {t.markers.length > 0 && (
          <button
            onClick={() => {
              const r = t.findMismatch();
              if (r) onJumpToStep(r.lastWrite?.step ?? r.marker.step);
            }}
          >
            Find first mismatch
          </button>
        )}
        {t.markerCheck === 'all_ok' && <div className="ok">✓ Every marker matches.</div>}
        {t.markerCheck && t.markerCheck !== 'all_ok' && (
          <div className="finding sev-high">
            {t.markerCheck.parseError ? (
              <span>Can't read the expected value <code>{t.markerCheck.marker.expected}</code>: {t.markerCheck.parseError}</span>
            ) : (
              <>
                <strong>
                  At step {t.markerCheck.marker.step + 1}, <code>{t.markerCheck.marker.name}</code> is{' '}
                  <code>{t.markerCheck.actual === undefined ? 'not defined' : clip(showPlain(t.markerCheck.actual), 80)}</code>, expected{' '}
                  <code>{t.markerCheck.marker.expected}</code>
                </strong>
                {t.markerCheck.lastWrite ? (
                  <div>
                    It got that value on <button className="link" onClick={() => onJumpToStep(t.markerCheck !== 'all_ok' && t.markerCheck ? t.markerCheck.lastWrite!.step : 0)}>line {t.markerCheck.lastWrite.line} (step {t.markerCheck.lastWrite.step + 1})</button>. That's the line to look at.
                  </div>
                ) : (
                  <div>It has had that value since the call started (it came from the arguments).</div>
                )}
              </>
            )}
          </div>
        )}
      </Section>

      <Section title="Invariants" defaultOpen={t.invariants.trim() !== ''}>
        <textarea
          value={t.invariants}
          onChange={(e) => t.setInvariants(e.target.value)}
          rows={Math.max(3, t.invariants.split('\n').length)}
          placeholder={'One Python expression per line, checked at every step:\nl <= r\nlen(stack) <= len(s)'}
          spellCheck={false}
          aria-label="Invariants"
        />
        <button onClick={() => void t.checkInvariants()} disabled={t.invariantCheck === 'running'}>
          {t.invariantCheck === 'running' ? 'Checking…' : 'Check invariants'}
        </button>
        {t.invariantCheck && t.invariantCheck !== 'running' && !t.invariantCheck.ok && <div className="banner bad">{t.invariantCheck.error}</div>}
        {t.invariantCheck && t.invariantCheck !== 'running' && t.invariantCheck.ok && (
          <ul className="invariants">
            {t.invariantCheck.results.map((r) => (
              <li key={r.expr}>
                <code>{r.expr}</code>{' '}
                {r.compileError ? (
                  <span className="bad">{r.compileError}</span>
                ) : r.firstFalse ? (
                  <span className="bad">
                    ✗ false at <button className="link" onClick={() => onJumpToStep(r.firstFalse!.step)}>step {r.firstFalse.step + 1} (line {r.firstFalse.line})</button>
                  </span>
                ) : r.firstError ? (
                  <span className="bad">
                    ✗ <button className="link" onClick={() => onJumpToStep(r.firstError!.step)}>step {r.firstError.step + 1}</button>: {r.firstError.msg}
                  </span>
                ) : r.applicable === 0 ? (
                  <span className="muted">never applied (its names weren't all defined at any step)</span>
                ) : (
                  <span className="ok">✓ held at all {r.applicable.toLocaleString('en-US')} steps where it applies</span>
                )}
                {r.unknown > 0 && <span className="muted"> · {r.unknown} steps skipped (truncated values)</span>}
              </li>
            ))}
          </ul>
        )}
      </Section>
      <ExplainSection t={t} />
    </div>
  );
}
