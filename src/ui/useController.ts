// Controller: holds problem, code, inputs, last trace. No tracing logic here.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parseDesign } from '../input/design';
import { toCallArgs } from '../input/manual';
import { parseTestcase } from '../input/parse';
import { parseJudge, type JudgeResult, type RawJudge } from '../leetcode/judge';
import { editorCodeLang, SUPPORTED_LANGUAGES, type CodeLang } from '../leetcode/language';
import { DOCK_PORT, hasTabsApi, isJudgePush, type PageContext } from '../shared/messages';
import { isDesign } from '../shared/metadata';
import type { Trace } from '../shared/trace';
import { TracerClient, TracerPool, type RunOptions, type TracerLanguage } from '../tracer/client';
import { runProbe, type ProbeProgress, type ProbeResult } from '../tracer/probe';
import { parseConstraints } from '../leetcode/constraints';
import { expectedFor } from '../leetcode/examples';
import { getPageContext } from './pageClient';

export type RunState =
  | { kind: 'idle' }
  | { kind: 'loading_page' }
  | { kind: 'running' }
  | { kind: 'error'; message: string };

export type ProbeState =
  | { kind: 'idle' }
  | { kind: 'running'; progress: ProbeProgress; code: string }
  | { kind: 'done'; result: ProbeResult; code: string; constraintsFound: boolean }
  | { kind: 'error'; message: string };

export function useController() {
  // One tracer per language, started when the editor's language needs it.
  const pool = useMemo(() => new TracerPool(), []);
  const [status, setStatus] = useState<Partial<Record<TracerLanguage, { ok: boolean | null; info: string }>>>({});
  const listening = useRef(new Set<TracerLanguage>());
  const [tracedLang, setTracedLang] = useState<CodeLang>({ language: 'python', typescript: false });
  const [ctx, setCtx] = useState<PageContext | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [exampleIdx, setExampleIdx] = useState(0);
  const [input, setInput] = useState('');
  const [run, setRun] = useState<RunState>({ kind: 'idle' });
  const [trace, setTrace] = useState<Trace | null>(null);
  const [tracedCode, setTracedCode] = useState('');
  const [tracedInput, setTracedInput] = useState('');
  const [runMs, setRunMs] = useState<number | null>(null);
  const [step, setStep] = useState(0);
  const lastSlug = useRef<string | null>(null);
  const tabId = useRef<number | null>(null);
  const [judge, setJudge] = useState<JudgeResult | null>(null);
  // Complexity probe (its own worker, so it never blocks normal traces).
  const [probe, setProbe] = useState<ProbeState>({ kind: 'idle' });
  const probeClient = useRef<TracerClient | null>(null);
  const probeCancelled = useRef(false);
  /** Bumped on every problem change; a probe started before that must not write its result. */
  const probeGen = useRef(0);
  /** Bumped whenever something slow happened; the UI opens the Speed tab. */
  const [speedFocus, setSpeedFocus] = useState(0);
  const startProbeRef = useRef<() => void>(() => {});
  const [expectedOverride, setExpectedOverride] = useState<{ input: string; expected?: string; source: 'leetcode' } | null>(null);
  const [autoTrace, setAutoTraceState] = useState(() => localStorage.getItem('lcvd.autoTrace') !== 'off');
  const setAutoTrace = useCallback((on: boolean) => {
    localStorage.setItem('lcvd.autoTrace', on ? 'on' : 'off');
    setAutoTraceState(on);
  }, []);

  useEffect(() => () => pool.kill(), [pool]);

  const refresh = useCallback(async (): Promise<PageContext | null> => {
    setRun({ kind: 'loading_page' });
    const res = await getPageContext();
    setRun({ kind: 'idle' });
    if (!res.ok) {
      setPageError(res.error);
      return null;
    }
    setPageError(null);
    tabId.current = res.tabId ?? null;
    setCtx(res.context);
    const slug = res.context.problem?.titleSlug ?? null;
    if (slug !== lastSlug.current) {
      // New problem: reset input to its first example.
      lastSlug.current = slug;
      setExampleIdx(0);
      setInput(res.context.problem?.exampleTestcases[0] ?? '');
      setTrace(null);
      setJudge(null);
      // The complexity estimate belongs to the old problem: stop it and clear it.
      probeGen.current++;
      probeCancelled.current = true;
      probeClient.current?.kill();
      probeClient.current = null;
      setProbe({ kind: 'idle' });
    }
    return res.context;
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // The editor's language decides which tracer to load (Pyodide or QuickJS); warm it up early.
  const editorLang = editorCodeLang(ctx?.language) ?? (ctx?.language ? null : { language: 'python' as const, typescript: false });
  const activeLang: TracerLanguage = editorLang?.language ?? 'python';
  useEffect(() => {
    if (!ctx) return;
    const c = pool.get(activeLang);
    if (!listening.current.has(activeLang)) {
      listening.current.add(activeLang);
      const label = { python: 'Python', javascript: 'JavaScript', cpp: 'the C/C++ compiler' }[activeLang];
      setStatus((s) => ({ ...s, [activeLang]: { ok: null, info: `Loading ${label}…` } }));
      c.onReady((ok, info) => setStatus((s) => ({ ...s, [activeLang]: { ok, info } })));
    }
    c.warmUp();
  }, [ctx, activeLang, pool]);
  const pyStatus = ctx && !editorLang
    ? { ok: false as boolean | null, info: `Not supported: ${ctx.language}` }
    : (status[activeLang] ?? { ok: null as boolean | null, info: 'Loading…' });

  const startTraceRef = useRef<(input?: string) => Promise<void>>(async () => {});
  const chooseExample = useCallback(
    (i: number) => {
      const tc = ctx?.problem?.exampleTestcases[i] ?? '';
      setExampleIdx(i);
      setInput(tc);
      // Already looking at a trace: trace the new example too, so what's shown matches the box.
      if (trace) void startTraceRef.current(tc);
    },
    [ctx, trace],
  );

  const startTrace = useCallback(async (inputOverride?: string) => {
    const c = await refresh(); // always trace the code currently in the editor
    const testcase = inputOverride ?? input;
    if (!c) return;
    if (!c.code) return setRun({ kind: 'error', message: c.errors.join(' ') || 'No code found.' });
    const lang = editorCodeLang(c.language) ?? (c.language ? null : { language: 'python' as const, typescript: false });
    if (!lang) {
      return setRun({
        kind: 'error',
        message: `AlgoTrace supports ${SUPPORTED_LANGUAGES} (editor language: ${c.language}). Switch the editor to one of those.`,
      });
    }
    const meta = c.problem?.meta;
    let job: RunOptions;
    if (isDesign(meta)) {
      const call = parseDesign(meta, testcase);
      if (!call.ok) return setRun({ kind: 'error', message: call.error });
      job = { code: c.code, methodName: '', args: [], design: call.value, language: lang.language, typescript: lang.typescript, c: !!lang.c };
    } else {
      if (!meta?.name || !meta.params) {
        return setRun({ kind: 'error', message: 'Problem metadata is missing; cannot tell which method to call.' });
      }
      const parsed = parseTestcase(meta.params, testcase);
      if (!parsed.ok) return setRun({ kind: 'error', message: parsed.error });
      job = { code: c.code, methodName: meta.name, args: toCallArgs(meta, parsed.value), language: lang.language, typescript: lang.typescript, c: !!lang.c };
    }

    setRun({ kind: 'running' });
    const out = await pool.run(job);
    setTracedLang(lang);
    if (!out.ok) {
      setRun({ kind: 'error', message: out.error });
      if (out.killed) {
        setSpeedFocus((x) => x + 1);
        startProbeRef.current();
      }
      return;
    }
    setTrace(out.trace);
    setTracedInput(testcase);
    if (out.trace.status === 'step_limit') {
      setSpeedFocus((x) => x + 1);
      startProbeRef.current();
    }
    setTracedCode(c.code);
    setRunMs(out.ms);
    setStep(0);
    setRun({ kind: 'idle' });
  }, [pool, input, refresh]);

  startTraceRef.current = startTrace;

  const stop = useCallback(() => pool.kill(), [pool]);

  const cancelProbe = useCallback(() => {
    probeCancelled.current = true;
    probeClient.current?.kill();
    probeClient.current = null;
  }, []);

  const startProbe = useCallback(async () => {
    if (probe.kind === 'running') return;
    const c = await refresh();
    const meta = c?.problem?.meta;
    if (isDesign(meta)) {
      return setProbe({ kind: 'error', message: 'The complexity estimate is not available for design problems yet.' });
    }
    if (!c?.code || !meta?.name || !meta.params) {
      return setProbe({ kind: 'error', message: 'Need the code and problem metadata to estimate complexity.' });
    }
    const constraints = parseConstraints(c.problem?.constraintItems ?? [], meta.params);
    const gen = probeGen.current;
    const set = (s: ProbeState) => {
      if (gen === probeGen.current) setProbe(s);
    };
    probeCancelled.current = false;
    const lang = editorCodeLang(c.language) ?? { language: 'python' as const, typescript: false };
    probeClient.current ??= new TracerClient(lang.language);
    const pc = probeClient.current;
    set({ kind: 'running', progress: { points: [], current: null }, code: c.code });
    try {
      const result = await runProbe(pc, {
        code: c.code,
        lang,
        meta,
        constraints,
        onProgress: (progress) => set({ kind: 'running', progress, code: c.code! }),
        isCancelled: () => probeCancelled.current || gen !== probeGen.current,
      });
      set({ kind: 'done', result, code: c.code, constraintsFound: constraints.items.length > 0 });
    } catch (e) {
      set({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    } finally {
      pc.kill(); // free the second tracer
      if (probeClient.current === pc) probeClient.current = null;
    }
  }, [probe.kind, refresh]);
  startProbeRef.current = () => void startProbe();

  /** Put one of the judged cases in the input box (with LeetCode's expected output) and trace it. */
  const loadJudgeCase = useCallback(
    (result: JudgeResult, i: number, traceNow: boolean) => {
      const c = result.cases[i];
      if (!c) return;
      setInput(c.input);
      setExpectedOverride({ input: c.input, expected: c.expected, source: 'leetcode' });
      if (traceNow) void startTrace(c.input);
    },
    [startTrace],
  );

  // Run/Submit results pushed from the LeetCode tab.
  const onJudge = useRef<(raw: RawJudge) => void>(() => {});
  onJudge.current = (raw) => {
    void (async () => {
      const c = await refresh();
      // Design problems: each case is 2 lines (operations, arguments), whatever top-level params say.
      const meta = c?.problem?.meta;
      const result = parseJudge(raw, isDesign(meta) ? 2 : (meta?.params?.length ?? 0));
      setJudge(result);
      if (result.traceable && result.failingIndex !== null) loadJudgeCase(result, result.failingIndex, autoTrace);
      if (result.verdict === 'Time Limit Exceeded') {
        setSpeedFocus((x) => x + 1);
        startProbeRef.current();
      }
    })();
  };
  useEffect(() => {
    const listener = (msg: unknown, sender: chrome.runtime.MessageSender) => {
      if (!isJudgePush(msg)) return;
      if (tabId.current !== null && sender.tab?.id !== tabId.current) return; // another tab's result
      onJudge.current(msg.raw);
    };
    chrome.runtime.onMessage.addListener(listener);
    // Docked in the page in Firefox (no `tabs` API): results come through the background.
    const port = hasTabsApi() ? null : chrome.runtime.connect({ name: DOCK_PORT });
    port?.onMessage.addListener((msg: unknown) => {
      if (isJudgePush(msg)) onJudge.current(msg.raw);
    });
    return () => {
      chrome.runtime.onMessage.removeListener(listener);
      port?.disconnect();
    };
  }, []);

  // The expected answer of the input that was TRACED, not of what's in the box now: the box
  // may already hold another example, and comparing across inputs said "differs" wrongly.
  // Matched by content, not position: the description's example order can differ from
  // exampleTestcaseList (e.g. Count and Say).
  const exampleExpected = ctx?.problem
    ? expectedFor(ctx.problem.examples, ctx.problem.meta?.params?.map((p) => p.name) ?? [], tracedInput)
    : undefined;
  const expected =
    expectedOverride && expectedOverride.input === tracedInput
      ? expectedOverride.expected
      : exampleExpected;
  const expectedSource: 'leetcode' | 'example' | null =
    expectedOverride && expectedOverride.input === tracedInput && expected !== undefined
      ? expectedOverride.source
      : expected !== undefined
        ? 'example'
        : null;

  return {
    pyStatus,
    ctx,
    pageError,
    exampleIdx,
    chooseExample,
    input,
    setInput,
    run,
    trace,
    tracedCode,
    tracedInput,
    runMs,
    step,
    setStep,
    startTrace,
    stop,
    refresh,
    expected,
    expectedSource,
    judge,
    dismissJudge: () => setJudge(null),
    loadJudgeCase,
    autoTrace,
    setAutoTrace,
    tracedLang,
    pool,
    editorLang,
    tabId: () => tabId.current,
    probe,
    startProbe,
    cancelProbe,
    speedFocus,
  };
}
