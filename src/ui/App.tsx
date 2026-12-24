import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { diffSteps } from '../analysis/diff';
import { buildRecursionTree } from '../analysis/recursion';
import { CallStack } from './CallStack';
import { unionGraph, type GraphModel } from '../analysis/graphs';
import { indexUsage } from '../analysis/pointers';
import { firstWrongOp, opAtStep, opViews } from '../analysis/ops';
import { OpsTimeline } from './OpsTimeline';
import { isDesign } from '../shared/metadata';
import { setDisplayLanguage } from '../shared/display';
import { toLeetCode } from './format';
import { CodeView } from './CodeView';
import { JudgeBanner } from './JudgeBanner';
import { SpeedTab } from './SpeedTab';
import { CheckTab } from './CheckTab';
import { useCheckTools } from './useCheckTools';
import { heatLevels } from '../analysis/hotLines';
import { layoutCallTree } from './layout/callTreeLayout';
import { layoutLinkedLists } from './layout/listLayout';
import { frameLocals } from './locals';
import { ResultPanel } from './ResultPanel';
import { StepControls } from './StepControls';
import { useController } from './useController';
import { usePlayback } from './usePlayback';
import { ValueTree } from './ValueTree';
import { RecursionTreeView } from './viz/RecursionTreeView';
import { StructurePanel } from './viz/StructurePanel';

type Tab = 'structures' | 'variables' | 'recursion' | 'speed' | 'check';

export function App() {
  const c = useController();
  // Values are spelled like the traced language (None/True or null/true).
  setDisplayLanguage(c.trace?.language ?? c.editorLang?.language);
  const steps = c.trace?.steps ?? [];
  const pb = usePlayback(steps.length, c.step, c.setStep);
  const [tab, setTab] = useState<Tab>('structures');
  const [frameSel, setFrameSel] = useState<number | null>(null);
  const tools = useCheckTools(c);
  const [marking, setMarking] = useState<{ name: string; value: string } | null>(null);
  useEffect(() => setMarking(null), [c.step]);

  const listSlots = useMemo(() => layoutLinkedLists(c.trace?.steps ?? []), [c.trace]);
  const indexUse = useMemo(() => indexUsage(c.tracedCode), [c.tracedCode]);
  const recTree = useMemo(() => buildRecursionTree(c.trace?.steps ?? []), [c.trace]);
  const recLayout = useMemo(() => layoutCallTree(recTree), [recTree]);
  const hasRecursion = recTree.nodes.size > 1;
  const graphUnion = useMemo(() => {
    const cache = new Map<string, GraphModel | null>();
    return (name: string) => {
      if (!cache.has(name)) cache.set(name, unionGraph(c.trace?.steps ?? [], name));
      return cache.get(name)!;
    };
  }, [c.trace]);
  const heat = useMemo(() => (c.trace ? heatLevels(c.trace) : undefined), [c.trace]);
  const ops = useMemo(() => (c.trace?.ops ? opViews(c.trace, toLeetCode, c.expected) : undefined), [c.trace, c.expected]);
  const firstWrong = ops ? (firstWrongOp(ops)?.index ?? null) : null;
  useEffect(() => {
    if (c.speedFocus > 0) setTab('speed');
  }, [c.speedFocus]);
  const jumpToStep = (i: number) => {
    pb.setPlaying(false);
    c.setStep(i);
  };
  const jumpToLine = (line: number) => {
    const i = steps.findIndex((s) => s.line === line && s.event === 'line');
    if (i >= 0) {
      pb.setPlaying(false);
      c.setStep(i);
    }
  };

  const cur = steps[c.step];
  const prev = c.step > 0 ? steps[c.step - 1] : undefined;
  useEffect(() => setFrameSel(null), [c.step]); // follow the innermost frame by default
  useEffect(() => {
    if (tab === 'recursion' && !hasRecursion) setTab('structures');
  }, [tab, hasRecursion]);
  const frameIdx = frameSel ?? (cur ? cur.stack.length - 1 : 0);
  const frame = cur?.stack[frameIdx];
  const problem = c.ctx?.problem;
  const busy = c.run.kind === 'running' || c.run.kind === 'loading_page';
  const changedVars = cur && frame ? diffSteps(prev, cur, frame.frameId).changedLocals : undefined;
  const animStyle = { '--anim-ms': `${pb.animMs}ms` } as CSSProperties;

  return (
    <div className="app" style={animStyle}>
      <header>
        <h1>{problem?.title ?? 'AlgoTrace'}</h1>
        <span className={`py ${c.pyStatus.ok === false ? 'bad' : c.pyStatus.ok ? 'ok' : 'muted'}`}>{c.pyStatus.info}</span>
      </header>

      {c.pageError && <div className="banner bad">{c.pageError}</div>}
      {c.ctx?.errors.map((e) => (
        <div key={e} className="banner bad">{e}</div>
      ))}

      {c.judge && (
        <JudgeBanner
          result={c.judge}
          onTraceCase={(i) => c.loadJudgeCase(c.judge!, i, true)}
          onDismiss={c.dismissJudge}
          autoTrace={c.autoTrace}
          setAutoTrace={c.setAutoTrace}
        />
      )}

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
            {isDesign(problem?.meta)
              ? `${problem!.meta!.classname}: line 1 = operations, line 2 = their arguments`
              : problem?.meta?.params?.map((p) => `${p.name}: ${p.type}`).join(' · ')}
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
          <ResultPanel
            trace={c.trace}
            expected={c.expected}
            expectedSource={c.expectedSource}
            ms={c.runMs}
            {...(ops ? { ops, onJumpStep: jumpToStep } : {})}
          />
          {cur ? (
            <>
              <StepControls
                steps={steps}
                step={c.step}
                setStep={(i) => {
                  pb.setPlaying(false);
                  c.setStep(i);
                }}
                playing={pb.playing}
                onTogglePlay={pb.toggle}
                speed={pb.speed}
                setSpeed={pb.setSpeed}
              />
              {ops && <OpsTimeline views={ops} current={opAtStep(ops, c.step)} firstWrong={firstWrong} onJump={jumpToStep} />}
              <CodeView code={c.tracedCode} line={cur.line} heat={tab === 'speed' ? heat : undefined} />
              {cur.exception && <div className="banner bad">{cur.exception}</div>}
              {cur.event === 'return' && cur.returnValue && (
                <div className="banner">
                  <ValueTree vars={{ [`${cur.func}() returns`]: cur.returnValue }} heap={cur.heap} />
                </div>
              )}
              <nav className="tabs" role="tablist">
                <button role="tab" aria-selected={tab === 'structures'} onClick={() => setTab('structures')}>Structures</button>
                <button role="tab" aria-selected={tab === 'variables'} onClick={() => setTab('variables')}>Variables</button>
                {hasRecursion && (
                  <button role="tab" aria-selected={tab === 'recursion'} onClick={() => setTab('recursion')}>
                    Recursion <span className="muted">({recTree.nodes.size} calls)</span>
                  </button>
                )}
                <button role="tab" aria-selected={tab === 'speed'} onClick={() => setTab('speed')}>
                  Speed{c.trace.status === 'step_limit' && <span className="bad"> ●</span>}
                </button>
                <button role="tab" aria-selected={tab === 'check'} onClick={() => setTab('check')}>
                  Check{tools.markers.length > 0 && <span className="muted"> ({tools.markers.length})</span>}
                </button>
                <span className="tab-frame muted">{frame && `in ${frame.func}()`}</span>
              </nav>
              <div className="tab-body">
                {tab === 'structures' && <StructurePanel step={cur} prev={prev} frameIdx={frameIdx} listSlots={listSlots} graphUnion={graphUnion} indexUse={indexUse} />}
                {tab === 'variables' && frame && (
                  <>
                    <ValueTree
                      vars={frameLocals(frame.locals, cur.heap)}
                      heap={cur.heap}
                      changed={changedVars}
                      flashKey={cur.i}
                      onMark={(name) => setMarking({ name, value: '' })}
                    />
                    {marking && (
                      <form
                        className="mark-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!marking.value.trim()) return;
                          tools.addMarker(c.step, frame, marking.name, marking.value.trim());
                          setMarking(null);
                        }}
                      >
                        <label>
                          At step {c.step + 1}, I expected <code>{marking.name}</code> ={' '}
                          <input
                            autoFocus
                            value={marking.value}
                            onChange={(e) => setMarking({ ...marking, value: e.target.value })}
                            placeholder="e.g. 5, [1, 2], 'ab', None"
                            aria-label={`Expected value of ${marking.name}`}
                          />
                        </label>
                        <button type="submit" className="primary">Add marker</button>
                        <button type="button" onClick={() => setMarking(null)}>Cancel</button>
                      </form>
                    )}
                    {tools.markers.length > 0 && (
                      <div className="muted small">
                        {tools.markers.length} marker(s) set. Check them on the{' '}
                        <button className="link" onClick={() => setTab('check')}>Check tab</button>.
                      </div>
                    )}
                  </>
                )}
                {tab === 'recursion' && hasRecursion && (
                  <RecursionTreeView
                    tree={recTree}
                    layout={recLayout}
                    step={cur}
                    onJump={(i) => {
                      pb.setPlaying(false);
                      c.setStep(i);
                    }}
                  />
                )}
                {tab === 'check' && (
                  <CheckTab
                    t={tools}
                    onJumpToStep={(i) => {
                      pb.setPlaying(false);
                      c.setStep(Math.max(0, Math.min(steps.length - 1, i)));
                    }}
                  />
                )}
                {tab === 'speed' && (
                  <SpeedTab
                    trace={c.trace}
                    code={c.tracedCode}
                    probe={c.probe}
                    onStartProbe={() => void c.startProbe()}
                    onCancelProbe={c.cancelProbe}
                    onJumpToLine={jumpToLine}
                  />
                )}
                {cur.stdout && (
                  <>
                    <h2>Printed</h2>
                    <pre className="stdout">{cur.stdout}</pre>
                  </>
                )}
                <h2>Call stack</h2>
                <CallStack stack={cur.stack} selected={frameIdx} onSelect={setFrameSel} tree={recTree} />
              </div>
            </>
          ) : (
            <div className="muted">No steps recorded.</div>
          )}
        </>
      )}
      {!c.trace && c.probe.kind !== 'idle' && (
        <section>
          <h2>Speed</h2>
          <SpeedTab
            trace={null}
            code={c.probe.kind === 'error' ? '' : c.probe.code}
            probe={c.probe}
            onStartProbe={() => void c.startProbe()}
            onCancelProbe={c.cancelProbe}
            onJumpToLine={() => {}}
          />
        </section>
      )}
    </div>
  );
}
