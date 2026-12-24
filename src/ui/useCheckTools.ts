// State and actions for the wrong-answer tools (Check tab). Orchestration only:
// comparison/shrinking/markers are pure analysis; invariants run in checker.py.
import { useCallback, useEffect, useRef, useState } from 'react';
import { edgeCases } from '../analysis/edgeCases';
import { buildExplainPrompt, defaultFocus } from '../analysis/explainPrompt';
import { firstMismatch, type Marker, type MarkerResult } from '../analysis/markers';
import { showPlain, toPlain, type Plain } from '../analysis/values';
import { explain } from '../llm/explain';
import { DEFAULT_SETTINGS, loadSettings, onSettingsChange, type ExplainSettings } from '../llm/settings';
import { parseConstraints } from '../leetcode/constraints';
import type { Frame } from '../shared/trace';
import { TracerPool } from '../tracer/client';
import { editorCodeLang, guessCodeLang } from '../leetcode/language';
import type { CheckOutcome } from '../tracer/protocol';
import { isDesign } from '../shared/metadata';
import { opViews } from '../analysis/ops';
import { toLeetCode } from './format';
import { judgeOnce, runEdgeCases, shrinkInput, type EdgeRun, type Outcome, type ShrinkProgress, type ShrinkResult } from '../tracer/shrinker';
import type { useController } from './useController';

type Controller = ReturnType<typeof useController>;

export type CompareState = { kind: 'idle' } | { kind: 'running' } | { kind: 'done'; outcome: Outcome; input: string } | { kind: 'error'; message: string };
export type EdgeState = { kind: 'idle' } | { kind: 'running'; done: EdgeRun[]; total: number } | { kind: 'done'; runs: EdgeRun[] } | { kind: 'error'; message: string };
export type ExplainState = { kind: 'idle' } | { kind: 'running'; text: string } | { kind: 'done'; text: string; model: string } | { kind: 'error'; message: string };

export type ShrinkState =
  | { kind: 'idle' }
  | { kind: 'running'; progress: ShrinkProgress | null }
  | { kind: 'done'; result: ShrinkResult }
  | { kind: 'error'; message: string };

const store = {
  get: (k: string) => localStorage.getItem(k),
  set: (k: string, v: string) => localStorage.setItem(k, v),
};

export function useCheckTools(c: Controller) {
  const slug = c.ctx?.problem?.titleSlug ?? null;
  const [reference, setReferenceState] = useState('');
  const [unordered, setUnorderedState] = useState(false);
  const [invariants, setInvariantsState] = useState('');
  const [compare, setCompare] = useState<CompareState>({ kind: 'idle' });
  const [shrink, setShrink] = useState<ShrinkState>({ kind: 'idle' });
  const [markers, setMarkers] = useState<Marker[]>([]);
  const [markerCheck, setMarkerCheck] = useState<MarkerResult | 'all_ok' | null>(null);
  const [invariantCheck, setInvariantCheck] = useState<CheckOutcome | 'running' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [edge, setEdge] = useState<EdgeState>({ kind: 'idle' });
  const [settings, setSettings] = useState<ExplainSettings>(DEFAULT_SETTINGS);
  const [explainState, setExplainState] = useState<ExplainState>({ kind: 'idle' });
  const explainAbort = useRef<AbortController | null>(null);
  const helper = useRef<TracerPool | null>(null);
  const cancelled = useRef(false);

  // Per-problem saved state.
  useEffect(() => {
    if (!slug) return;
    setReferenceState(store.get(`lcvd.ref.${slug}`) ?? '');
    setInvariantsState(store.get(`lcvd.inv.${slug}`) ?? '');
    const u = store.get(`lcvd.unordered.${slug}`);
    setUnorderedState(u === null ? !!c.ctx?.problem?.anyOrder : u === '1');
    setCompare({ kind: 'idle' });
    setShrink({ kind: 'idle' });
  }, [slug]); // eslint-disable-line react-hooks/exhaustive-deps

  // Markers and checks belong to one trace.
  useEffect(() => {
    setMarkers([]);
    setMarkerCheck(null);
    setInvariantCheck(null);
  }, [c.trace]);

  useEffect(() => () => helper.current?.kill(), []);

  useEffect(() => {
    void loadSettings().then(setSettings);
    return onSettingsChange(setSettings);
  }, []);
  useEffect(() => setExplainState({ kind: 'idle' }), [c.trace]);

  const setReference = (v: string) => {
    setReferenceState(v);
    if (slug) store.set(`lcvd.ref.${slug}`, v);
  };
  const setUnordered = (v: boolean) => {
    setUnorderedState(v);
    if (slug) store.set(`lcvd.unordered.${slug}`, v ? '1' : '0');
  };
  const setInvariants = (v: string) => {
    setInvariantsState(v);
    if (slug) store.set(`lcvd.inv.${slug}`, v);
  };

  const prepare = useCallback(async () => {
    const ctx = await c.refresh();
    const meta = ctx?.problem?.meta;
    const design = isDesign(meta);
    if (!ctx?.code || !meta || (!design && (!meta.name || !meta.params))) return { error: 'Need your code and the problem metadata.' } as const;
    const codeLang = editorCodeLang(ctx.language) ?? { language: 'python' as const, typescript: false };
    const refLang = guessCodeLang(reference);
    if (!reference.trim()) return { error: 'Paste a reference solution first (Python, JavaScript or TypeScript).' } as const;
    // Python needs `class Solution` / the design class; JavaScript the function / class by name.
    const name = design ? meta.classname! : meta.name!;
    const found = refLang.c
      ? new RegExp(`\\b${design ? `${name.charAt(0).toLowerCase()}${name.slice(1)}Create` : name}\\s*\\(`).test(reference)
      : refLang.language === 'python' || refLang.language === 'cpp'
      ? new RegExp(`class\\s+${design ? name : 'Solution'}\\b`).test(reference)
      : new RegExp(`\\b(function|class|var|let|const)\\s+${name}\\b`).test(reference);
    if (!found) {
      const what = refLang.language === 'python'
        ? `a class ${design ? name : 'Solution'} with the same ${design ? 'methods' : 'method'}`
        : design ? `a class ${name} (or function ${name}) with the same methods` : `a function ${name}`;
      return { error: `Your reference doesn't define ${what}.` } as const;
    }
    helper.current ??= new TracerPool();
    return {
      runner: helper.current,
      judge: { code: ctx.code, reference, meta, unordered, codeLang, refLang },
      constraints: parseConstraints(ctx.problem?.constraintItems ?? [], design ? [] : (meta.params ?? [])),
    } as const;
  }, [c, reference, unordered]);

  const runCompare = useCallback(async () => {
    setCompare({ kind: 'running' });
    const p = await prepare();
    if ('error' in p) return setCompare({ kind: 'error', message: p.error! });
    const input = c.input;
    const outcome = await judgeOnce(p.runner, p.judge, input);
    setCompare({ kind: 'done', outcome, input });
  }, [prepare, c.input]);

  const runShrink = useCallback(async () => {
    cancelled.current = false;
    setShrink({ kind: 'running', progress: null });
    const p = await prepare();
    if ('error' in p) return setShrink({ kind: 'error', message: p.error! });
    try {
      const result = await shrinkInput(p.runner, {
        ...p.judge,
        constraints: p.constraints,
        input: c.input,
        onProgress: (progress) => setShrink({ kind: 'running', progress }),
        isCancelled: () => cancelled.current,
      });
      setShrink({ kind: 'done', result });
    } catch (e) {
      setShrink({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }, [prepare, c.input]);

  const cancelShrink = () => {
    cancelled.current = true;
  };

  const runEdge = useCallback(async () => {
    cancelled.current = false;
    const p = await prepare();
    if ('error' in p) return setEdge({ kind: 'error', message: p.error! });
    if (isDesign(p.judge.meta)) return setEdge({ kind: 'error', message: 'Edge cases are not available for design problems yet.' });
    const base = c.ctx?.problem?.exampleTestcases[0] ?? c.input;
    const cases = edgeCases(p.judge.meta.params ?? [], p.constraints, base);
    if (cases.length === 0) return setEdge({ kind: 'error', message: "Couldn't build edge cases for these parameter types." });
    setEdge({ kind: 'running', done: [], total: cases.length });
    const runs = await runEdgeCases(p.runner, p.judge, cases, {
      onProgress: (done) => setEdge({ kind: 'running', done, total: cases.length }),
      isCancelled: () => cancelled.current,
    });
    setEdge({ kind: 'done', runs });
  }, [prepare, c.ctx, c.input]);

  /** What Explain would send for the current trace (shown in the preview). */
  const explainPrompt = (): string | null => {
    const t = c.trace;
    if (!t) return null;
    let expected = c.expected;
    let expectedSource =
      c.expectedSource === 'leetcode' ? 'LeetCode'
      : c.expectedSource === 'reference' ? 'my brute-force reference'
      : c.expectedSource === 'example' ? "the problem's example" : undefined;
    if (expected === undefined && compare.kind === 'done' && compare.input === c.tracedInput && compare.outcome.kind !== 'invalid' && 'ref' in compare.outcome) {
      // Design: keep it JSON so it splits into per-op expected values.
      expected = t.ops ? JSON.stringify(compare.outcome.ref) : showPlain(compare.outcome.ref);
      expectedSource = 'my brute-force reference';
    }
    // Focus: a marker's wrong write, else the first invariant violation, else exception/end.
    // Design problems default to the end of the first wrong op (buildExplainPrompt picks it).
    let focus: { step: number; reason: string } | undefined = t.ops ? undefined : defaultFocus(t);
    if (markerCheck && markerCheck !== 'all_ok' && markerCheck.lastWrite) {
      focus = { step: markerCheck.lastWrite.step, reason: `where ${markerCheck.marker.name} got a value I didn't expect (I expected ${markerCheck.marker.expected} at step #${markerCheck.marker.step + 1})` };
    } else if (invariantCheck && invariantCheck !== 'running' && invariantCheck.ok) {
      const bad = invariantCheck.results.find((r) => r.firstFalse);
      if (bad?.firstFalse) focus = { step: bad.firstFalse.step, reason: `where my invariant \`${bad.expr}\` first became false` };
    }
    return buildExplainPrompt({
      code: c.tracedCode,
      input: c.tracedInput,
      output: t.result ? showPlain(toPlain(t.result, t.resultHeap ?? {})) : undefined,
      expected,
      expectedSource,
      trace: t,
      ...(focus ? { focus } : {}),
      problemTitle: c.ctx?.problem?.title,
      language: c.tracedLang.language === 'python' ? 'Python' : c.tracedLang.language === 'cpp' ? (c.tracedLang.c ? 'C' : 'C++') : c.tracedLang.typescript ? 'TypeScript' : 'JavaScript',
      ...(t.ops ? { ops: opViews(t, toLeetCode, expected) } : {}),
    });
  };

  const runExplain = async () => {
    const prompt = explainPrompt();
    if (!prompt) return setExplainState({ kind: 'error', message: 'Trace a failing input first.' });
    explainAbort.current?.abort();
    const ac = new AbortController();
    explainAbort.current = ac;
    setExplainState({ kind: 'running', text: '' });
    const r = await explain(settings, prompt, (text) => setExplainState({ kind: 'running', text }), { signal: ac.signal });
    setExplainState(r.ok ? { kind: 'done', text: r.text, model: r.model } : { kind: 'error', message: r.error });
  };
  const cancelExplain = () => explainAbort.current?.abort();

  /** Trace `tc`; with the reference's answer for it (shrink / edge cases), show that as the expected output. */
  const loadInput = (tc: string, outcome?: Outcome) => {
    const ref = outcome && outcome.kind !== 'invalid' && 'ref' in outcome ? asLeetCodeText(outcome.ref) : null;
    if (ref !== null) c.setReferenceExpected(tc, ref);
    c.setInput(tc);
    void c.startTrace(tc);
  };

  const copyInput = async (tc: string) => {
    try {
      await navigator.clipboard.writeText(tc);
      setNotice("Copied. In LeetCode open Testcase → Source (bottom left), paste it, and click Run to get LeetCode's expected output.");
    } catch {
      setNotice("Couldn't copy (the panel needs focus). Select the text and copy it.");
    }
  };

  const addMarker = (step: number, frame: Frame, name: string, expected: string) => {
    setMarkers((ms) => [...ms, { id: `${step}:${frame.frameId}:${name}:${Date.now()}`, step, frameId: frame.frameId, func: frame.func, name, expected }]);
    setMarkerCheck(null);
  };
  const removeMarker = (id: string) => {
    setMarkers((ms) => ms.filter((m) => m.id !== id));
    setMarkerCheck(null);
  };
  const findMismatch = (): MarkerResult | null => {
    const r = c.trace ? firstMismatch(c.trace.steps, markers) : null;
    setMarkerCheck(r ?? 'all_ok');
    return r;
  };

  const checkInvariants = async () => {
    const exprs = invariants.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    if (c.tracedLang.language !== 'python') {
      return setInvariantCheck({ ok: false, error: 'Invariants work for Python traces only for now.' });
    }
    if (exprs.length === 0) return setInvariantCheck({ ok: false, error: 'Write one Python expression per line, e.g. l <= r' });
    setInvariantCheck('running');
    setInvariantCheck(await c.client.checkInvariants(exprs));
  };

  return {
    reference, setReference, unordered, setUnordered,
    compare, runCompare, shrink, runShrink, cancelShrink,
    loadInput, copyInput, notice, clearNotice: () => setNotice(null),
    markers, addMarker, removeMarker, markerCheck, findMismatch,
    invariants, setInvariants, invariantCheck, checkInvariants,
    edge, runEdge, settings, explainState, explainPrompt, runExplain, cancelExplain,
  };
}

/** A reference result as LeetCode prints it, if it is plain JSON (lists, numbers, strings, null, booleans). */
function asLeetCodeText(v: Plain): string | null {
  const ok = (x: unknown): boolean =>
    x === null || ['number', 'string', 'boolean'].includes(typeof x) || (Array.isArray(x) && x.every(ok));
  return ok(v) ? JSON.stringify(v) : null;
}
