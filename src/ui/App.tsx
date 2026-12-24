import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { diffSteps } from '../analysis/diff';
import { buildRecursionTree } from '../analysis/recursion';
import { CallStack } from './CallStack';
import { clip } from './viz/svg';
import { unionGraph, type GraphModel } from '../analysis/graphs';
import { indexUsage } from '../analysis/pointers';
import { firstWrongOp, opAtStep, opViews } from '../analysis/ops';
import { OpsTimeline } from './OpsTimeline';
import { isDesign } from '../shared/metadata';
import { setDisplayLanguage } from '../shared/display';
import { preview, toLeetCode } from './format';
import { CodeView } from './CodeView';
import { JudgeBanner } from './JudgeBanner';
import { SpeedTab } from './SpeedTab';
import { CheckTab } from './CheckTab';
import { useCheckTools } from './useCheckTools';
import { heatLevels } from '../analysis/hotLines';
import { layoutLinkedLists } from './layout/listLayout';
import { frameLocals } from './locals';
import { ResultChips, ResultPanel } from './ResultPanel';
import { StepControls, stepText } from './StepControls';
import { useController } from './useController';
import { useSplit } from './useSplit';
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
  const [inputOpen, setInputOpen] = useState(true);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const tools = useCheckTools(c);
  const split = useSplit();
  const [marking, setMarking] = useState<{ name: string; value: string } | null>(null);
  useEffect(() => setMarking(null), [c.step]);
  // A finished trace folds the input to one line, so the tabs get the room.
  useEffect(() => {
    if (c.trace) setInputOpen(false);
  }, [c.trace]);

  const listSlots = useMemo(() => layoutLinkedLists(c.trace?.steps ?? []), [c.trace]);
  const indexUse = useMemo(() => indexUsage(c.tracedCode), [c.tracedCode]);
  const recTree = useMemo(() => buildRecursionTree(c.trace?.steps ?? []), [c.trace]);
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
    c.setStep(Math.max(0, Math.min(steps.length - 1, i)));
  };
  const jumpToLine = (line: number) => {
    const i = steps.findIndex((s) => s.line === line && s.event === 'line');
    if (i >= 0) jumpToStep(i);
  };

  const cur = steps[c.step];
  const prev = c.step > 0 ? steps[c.step - 1] : undefined;
  useEffect(() => setFrameSel(null), [c.step]); // follow the innermost frame by default
  useEffect(() => {
    if (tab === 'recursion' && c.trace && !hasRecursion) setTab('structures');
  }, [tab, hasRecursion, c.trace]);
  const frameIdx = frameSel ?? (cur ? cur.stack.length - 1 : 0);
  const frame = cur?.stack[frameIdx];
  const problem = c.ctx?.problem;
  const busy = c.run.kind === 'running' || c.run.kind === 'loading_page';
  const changedVars = cur && frame ? diffSteps(prev, cur, frame.frameId).changedLocals : undefined;
  const animStyle = { '--anim-ms': `${pb.animMs}ms` } as CSSProperties;
  const codeLines = c.tracedCode.split('\n');
  const inputSummary = c.input.split('\n').filter((l) => l.trim()).join('  ·  ') || 'no input';

  const callStack = cur && (
    <>
      <h2>Call stack</h2>
      <CallStack stack={cur.stack} selected={frameIdx} onSelect={setFrameSel} tree={recTree} />
    </>
  );
  const returned = cur?.event === 'return' && cur.returnValue && (
    <div className="banner">
      <ValueTree vars={{ [`${cur.func}() returns`]: cur.returnValue }} heap={cur.heap} />
    </div>
  );
  const tabButton = (t: Tab, label: ReactNode) => (
    <button role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{label}</button>
  );

  return (
    <div className="app" style={animStyle}>
      <div className="top">
        <header>
          <h1 title={problem?.title}>{problem?.title ?? 'AlgoTrace'}</h1>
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
          <div className="inputbar">
            {problem && problem.exampleTestcases.length > 0 && (
              <select value={c.exampleIdx} onChange={(e) => c.chooseExample(Number(e.target.value))} aria-label="Example">
                {problem.exampleTestcases.map((_, i) => (
                  <option key={i} value={i}>Example {i + 1}</option>
                ))}
              </select>
            )}
            <button
              className="input-summary"
              onClick={() => setInputOpen(!inputOpen)}
              aria-expanded={inputOpen}
              title={inputOpen ? 'Hide the input editor' : `Edit the input:\n${c.input}`}
            >
              <span className="caret" aria-hidden="true">{inputOpen ? '▾' : '▸'}</span>
              {inputOpen ? 'Input' : inputSummary}
            </button>
            {c.run.kind === 'running' ? (
              <button onClick={c.stop}>Stop</button>
            ) : (
              <button className="primary" onClick={() => void c.startTrace()} disabled={busy}>Trace</button>
            )}
          </div>
          {inputOpen && (
            <>
              <span className="muted small">
                {isDesign(problem?.meta)
                  ? `${problem!.meta!.classname}: line 1 = operations, line 2 = their arguments`
                  : problem?.meta?.params?.map((p) => `${p.name}: ${p.type}`).join(' · ')}
              </span>
              <textarea
                value={c.input}
                onChange={(e) => c.setInput(e.target.value)}
                rows={Math.min(8, Math.max(2, c.input.split('\n').length))}
                spellCheck={false}
                aria-label="Test input, one line per parameter"
              />
              <div className="row">
                <button onClick={() => void c.refresh()} disabled={busy}>Reload from page</button>
                {c.run.kind === 'running' && <span className="muted">Tracing…</span>}
              </div>
            </>
          )}
          {c.run.kind === 'error' && <div className="banner bad">{c.run.message}</div>}
        </section>

        {c.trace && (
          <ResultChips
            trace={c.trace}
            expected={c.expected}
            expectedSource={c.expectedSource}
            ms={c.runMs}
            open={detailsOpen}
            onToggle={() => setDetailsOpen(!detailsOpen)}
            {...(ops ? { ops } : {})}
          />
        )}
        {c.trace && detailsOpen && (
          <ResultPanel
            trace={c.trace}
            expected={c.expected}
            expectedSource={c.expectedSource}
            ms={c.runMs}
            {...(ops ? { ops, onJumpStep: jumpToStep } : {})}
          />
        )}
      </div>

      {c.trace && cur && (
        <>
          <nav className="tabs" role="tablist">
            {tabButton('structures', 'Structures')}
            {tabButton('variables', 'Variables')}
            {hasRecursion && tabButton('recursion', <>Recursion <span className="muted">{recTree.nodes.size}</span></>)}
            {tabButton('speed', <>Speed{c.trace.status === 'step_limit' && <span className="bad"> ●</span>}</>)}
            {tabButton('check', <>Check{tools.markers.length > 0 && <span className="muted"> {tools.markers.length}</span>}</>)}
            <button
              className={`expand-btn${split.expanded ? ' on' : ''}`}
              aria-pressed={split.expanded}
              onClick={() => split.setExpanded(!split.expanded)}
              title={split.expanded ? 'Show the code again' : 'Hide the code so this tab fills the panel'}
            >
              {split.expanded ? '⤡ Show code' : '⤢ Expand'}
            </button>
          </nav>

          <div className="stepbar">
            <StepControls
              steps={steps}
              step={c.step}
              setStep={jumpToStep}
              playing={pb.playing}
              onTogglePlay={pb.toggle}
              speed={pb.speed}
              setSpeed={pb.setSpeed}
            />
            {ops && <OpsTimeline views={ops} current={opAtStep(ops, c.step)} firstWrong={firstWrong} onJump={jumpToStep} />}
            <button className="linestrip" onClick={() => split.setExpanded(false)} title="Show the code">
              <span className="ls-where">
                {stepText(cur)}
                {frame && cur.event === 'line' && ` · ${frame.func}()`}
              </span>
              {cur.event === 'return' && cur.returnValue ? (
                <code>→ {clip(preview(cur.returnValue, cur.heap), 80)}</code>
              ) : (
                <code>{(codeLines[cur.line - 1] ?? '').trim()}</code>
              )}
            </button>
            {cur.exception && <div className="banner bad">{cur.exception}</div>}
          </div>

          <div ref={split.box} className={`work${split.expanded ? ' expanded' : ''}`} style={{ '--split': `${split.frac * 100}%` } as CSSProperties}>
          {!split.expanded && (
            <>
              <div className="code-pane">
                <CodeView
                  code={c.tracedCode}
                  line={cur.line}
                  className="tall"
                  {...(tab === 'speed' && heat ? { heat, onLineClick: jumpToLine } : {})}
                />
              </div>
              <div className="divider" {...split.divider} />
            </>
          )}
          <div className={`tab-body tab-${tab}`}>
            {tab === 'structures' && (
              <>
                {returned}
                <StructurePanel step={cur} prev={prev} frameIdx={frameIdx} listSlots={listSlots} graphUnion={graphUnion} indexUse={indexUse} />
              </>
            )}
            {tab === 'variables' && frame && (
              <>
                {returned}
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
                {cur.stdout && (
                  <>
                    <h2>Printed</h2>
                    <pre className="stdout">{cur.stdout}</pre>
                  </>
                )}
                {callStack}
              </>
            )}
            {tab === 'recursion' && hasRecursion && <RecursionTreeView tree={recTree} step={cur} onJump={jumpToStep} />}
            {tab === 'check' && <CheckTab t={tools} onJumpToStep={jumpToStep} />}
            {tab === 'speed' && (
              <SpeedTab
                trace={c.trace}
                code={c.tracedCode}
                probe={c.probe}
                onStartProbe={() => void c.startProbe()}
                onCancelProbe={c.cancelProbe}
                onJumpToLine={jumpToLine}
                {...(heat && split.expanded ? { heat } : {})}
              />
            )}
          </div>
          </div>
        </>
      )}
      {c.trace && !cur && <div className="tab-body muted">No steps recorded.</div>}
      {!c.trace && c.probe.kind !== 'idle' && (
        <div className="tab-body">
          <h2>Speed</h2>
          <SpeedTab
            trace={null}
            code={c.probe.kind === 'error' ? '' : c.probe.code}
            probe={c.probe}
            onStartProbe={() => void c.startProbe()}
            onCancelProbe={c.cancelProbe}
            onJumpToLine={() => {}}
          />
        </div>
      )}
    </div>
  );
}
