import { useEffect, useState } from 'react';
import { isRef, type Value } from '../shared/trace';
import { CallStack } from './CallStack';
import type { Heap } from './format';
import { CodeView } from './CodeView';
import { ResultPanel } from './ResultPanel';
import { StepControls } from './StepControls';
import { useController } from './useController';
import { ValueTree } from './ValueTree';

/** Hide `self` when it's a field-less Solution instance (pure noise). */
function visibleLocals(locals: Record<string, Value>, heap: Heap): Record<string, Value> {
  const self = locals.self;
  if (!self || !isRef(self)) return locals;
  const obj = heap[self.ref];
  if (!obj || !('fields' in obj) || Object.keys(obj.fields).length > 0) return locals;
  const { self: _hidden, ...rest } = locals;
  return rest;
}

export function App() {
  const c = useController();
  const [frameSel, setFrameSel] = useState<number | null>(null);
  const cur = c.trace?.steps[c.step];
  useEffect(() => setFrameSel(null), [c.step]); // follow the innermost frame by default
  const frameIdx = frameSel ?? (cur ? cur.stack.length - 1 : 0);
  const frame = cur?.stack[frameIdx];
  const problem = c.ctx?.problem;
  const busy = c.run.kind === 'running' || c.run.kind === 'loading_page';

  return (
    <div className="app">
      <header>
        <h1>{problem?.title ?? 'LeetCode Visual Debugger'}</h1>
        <span className={`py ${c.pyStatus.ok === false ? 'bad' : c.pyStatus.ok ? 'ok' : 'muted'}`}>{c.pyStatus.info}</span>
      </header>

      {c.pageError && <div className="banner bad">{c.pageError}</div>}
      {c.ctx?.errors.map((e) => (
        <div key={e} className="banner bad">{e}</div>
      ))}

      <section className="input">
        <div className="row">
          <label>
            Input{' '}
            {problem && problem.exampleTestcases.length > 0 && (
              <select value={c.exampleIdx} onChange={(e) => c.chooseExample(Number(e.target.value))}>
                {problem.exampleTestcases.map((_, i) => (
                  <option key={i} value={i}>Example {i + 1}</option>
                ))}
              </select>
            )}
          </label>
          <span className="muted">
            {problem?.meta?.params?.map((p) => `${p.name}: ${p.type}`).join(' · ')}
          </span>
        </div>
        <textarea
          value={c.input}
          onChange={(e) => c.setInput(e.target.value)}
          rows={Math.max(2, c.input.split('\n').length)}
          spellCheck={false}
          aria-label="Test input, one line per parameter"
        />
        <div className="row">
          <button className="primary" onClick={() => void c.startTrace()} disabled={busy}>
            {c.run.kind === 'running' ? 'Tracing…' : 'Trace'}
          </button>
          {c.run.kind === 'running' && <button onClick={c.stop}>Stop</button>}
          <button onClick={() => void c.refresh()} disabled={busy}>Reload from page</button>
        </div>
        {c.run.kind === 'error' && <div className="banner bad">{c.run.message}</div>}
      </section>

      {c.trace && (
        <>
          <ResultPanel trace={c.trace} expected={c.expected} ms={c.runMs} />
          {c.trace.steps.length > 0 ? (
            <>
              <StepControls steps={c.trace.steps} step={c.step} setStep={c.setStep} />
              <div className="panes">
                <CodeView code={c.tracedCode} line={cur?.line ?? null} />
                <div className="side">
                  <h2>Variables {frame && <span className="muted">in {frame.func}()</span>}</h2>
                  {frame && cur && <ValueTree vars={visibleLocals(frame.locals, cur.heap)} heap={cur.heap} />}
                  {cur?.event === 'return' && cur.returnValue && (
                    <>
                      <h2>Returning</h2>
                      <ValueTree vars={{ [`${cur.func}()`]: cur.returnValue }} heap={cur.heap} />
                    </>
                  )}
                  {cur?.exception && <div className="banner bad">{cur.exception}</div>}
                  {cur?.stdout && (
                    <>
                      <h2>Printed</h2>
                      <pre className="stdout">{cur.stdout}</pre>
                    </>
                  )}
                  <h2>Call stack</h2>
                  {cur && <CallStack stack={cur.stack} selected={frameIdx} onSelect={setFrameSel} />}
                </div>
              </div>
            </>
          ) : (
            <div className="muted">No steps recorded.</div>
          )}
        </>
      )}
    </div>
  );
}
